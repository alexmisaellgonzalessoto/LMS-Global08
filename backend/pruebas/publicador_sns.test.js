const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SNSClient } = require("@aws-sdk/client-sns");
const { crearPublicadorSns } = require("../src/publicador_sns");

const cuentaId = "123456789012";
const tema = `arn:aws:sns:us-east-2:${cuentaId}:prueba`;
const notificacion = {
  id: "00000000-0000-4000-8000-000000000001",
  institucion_id: "00000000-0000-4000-8000-000000000002",
  destinatario_id: "00000000-0000-4000-8000-000000000003",
  titulo: "Nueva tarea publicada", mensaje: "Se publico una tarea del curso."
};

test("Publica el aviso en el tema indicado usando el SDK sin acceder a AWS", async () => {
  let llamadas = 0;
  let cerrado = false;
  const cliente = new SNSClient({
    region: "us-east-2", credentials: { accessKeyId: "PRUEBA", secretAccessKey: "prueba-sin-acceso" },
    requestHandler: {
      handle: async solicitud => {
        llamadas++;
        assert.equal(solicitud.hostname, "sns.us-east-2.amazonaws.com");
        const parametros = new URLSearchParams(typeof solicitud.body === "string" ? solicitud.body : Buffer.from(solicitud.body).toString("utf8"));
        assert.equal(parametros.get("Action"), "Publish");
        assert.equal(parametros.get("TopicArn"), tema);
        assert.equal(parametros.get("Message"), `${notificacion.titulo}\n\n${notificacion.mensaje}`);
        assert.equal(parametros.has("PhoneNumber"), false);
        assert.equal(parametros.has("TargetArn"), false);
        assert.equal(parametros.has("Subject"), false);
        const atributos = {};
        for (let indice = 1; indice <= 3; indice++) {
          assert.equal(parametros.get(`MessageAttributes.entry.${indice}.Value.DataType`), "String");
          atributos[parametros.get(`MessageAttributes.entry.${indice}.Name`)] = parametros.get(`MessageAttributes.entry.${indice}.Value.StringValue`);
        }
        assert.deepEqual(atributos, { notificacion_id: notificacion.id, institucion_id: notificacion.institucion_id, destinatario_id: notificacion.destinatario_id });
        return { response: { statusCode: 200, headers: { "content-type": "text/xml" }, body: Buffer.from('<PublishResponse xmlns="https://sns.amazonaws.com/doc/2010-03-31/"><PublishResult><MessageId>confirmado</MessageId></PublishResult><ResponseMetadata><RequestId>prueba</RequestId></ResponseMetadata></PublishResponse>') } };
      },
      destroy: () => { cerrado = true; }
    }
  });
  const publicador = crearPublicadorSns({ cuentaId, cliente });
  assert.deepEqual(await publicador.enviar(tema, notificacion), { notificacion_id: notificacion.id, mensaje_id: "confirmado" });
  assert.equal(llamadas, 1);
  publicador.cerrar();
  assert.equal(cerrado, true);
});

test("Rechaza otras cuentas, regiones y destinos que no sean temas estandar", async () => {
  let llamadas = 0;
  const cliente = { send: async () => { llamadas++; } };
  for (const cuenta of [null, "", "123"]) await assert.rejects(crearPublicadorSns({ cuentaId: cuenta, cliente }).enviar(tema, notificacion), /cuenta/);
  const publicador = crearPublicadorSns({ cuentaId, cliente });
  for (const destino of [null, "", "https://ejemplo.invalid", tema.replace("us-east-2", "us-east-1"), tema.replace(cuentaId, "999999999999"), `${tema}.fifo`, `${tema}/otra-ruta`, `${tema}\n`]) await assert.rejects(publicador.enviar(destino, notificacion), /destino/);
  assert.equal(llamadas, 0);
});

test("Valida el aviso y no acepta destinos ni identidades alternativos desde campos extra", async () => {
  let llamadas = 0;
  const publicador = crearPublicadorSns({ cuentaId, cliente: { send: async () => { llamadas++; } } });
  for (const aviso of [null, [], {}, { ...notificacion, id: "invalido" }, { ...notificacion, institucion_id: "invalido" }, { ...notificacion, destinatario_id: "invalido" }, { ...notificacion, titulo: " " }, { ...notificacion, titulo: "x".repeat(201) }, { ...notificacion, mensaje: " " }, { ...notificacion, mensaje: "x".repeat(4001) }, { ...notificacion, PhoneNumber: "+10000000000" }, { ...notificacion, tema_arn: tema }]) await assert.rejects(publicador.enviar(tema, aviso), /datos de la notificacion/);
  assert.equal(llamadas, 0);
});

test("No considera enviado un aviso sin identificador de confirmacion", async () => {
  for (const resultado of [{}, { MessageId: "" }, { MessageId: " " }, { MessageId: "x".repeat(101) }]) {
    const publicador = crearPublicadorSns({ cuentaId, cliente: { send: async (comando, opciones) => { assert.ok(opciones.abortSignal instanceof AbortSignal); return resultado; } } });
    await assert.rejects(publicador.enviar(tema, notificacion), /no confirmo/);
  }
});

test("Un fallo permite reintentar conservando el identificador de la notificacion", async () => {
  const identificadores = [];
  const publicador = crearPublicadorSns({ cuentaId, cliente: { send: async comando => {
    identificadores.push(comando.input.MessageAttributes.notificacion_id.StringValue);
    if (identificadores.length === 1) throw new Error("Servicio no disponible");
    return { MessageId: "confirmado" };
  } } });
  await assert.rejects(publicador.enviar(tema, notificacion), /Servicio no disponible/);
  assert.equal((await publicador.enviar(tema, notificacion)).notificacion_id, notificacion.id);
  assert.deepEqual(identificadores, [notificacion.id, notificacion.id]);
});
