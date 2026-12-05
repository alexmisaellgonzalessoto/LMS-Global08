const assert = require("node:assert/strict");
const { test } = require("node:test");
const { EventBridgeClient } = require("@aws-sdk/client-eventbridge");
const { crearEmisorEventos } = require("../src/emisor_eventos");

const busArn = "arn:aws:events:us-east-2:123456789012:event-bus/prueba";
const evento = {
  institucion_id: "00000000-0000-4000-8000-000000000001",
  evento_id: "00000000-0000-4000-8000-000000000002",
  tarea_id: "00000000-0000-4000-8000-000000000003"
};

test("Envia identificadores al bus configurado con el SDK sin conectarse a AWS", async () => {
  const solicitudes = [];
  let cerrado = false;
  const cliente = new EventBridgeClient({
    region: "us-east-2",
    credentials: { accessKeyId: "PRUEBA", secretAccessKey: "prueba-sin-acceso" },
    requestHandler: {
      handle: async solicitud => {
        solicitudes.push(solicitud);
        const cuerpo = JSON.parse(Buffer.from(solicitud.body).toString("utf8"));
        assert.equal(solicitud.hostname, "events.us-east-2.amazonaws.com");
        assert.equal(cuerpo.Entries.length, 1);
        assert.deepEqual(cuerpo.Entries[0], { EventBusName: busArn, Source: "lms.tareas", DetailType: "tarea_publicada", Detail: JSON.stringify(evento) });
        return { response: { statusCode: 200, headers: {}, body: Buffer.from(JSON.stringify({ FailedEntryCount: 0, Entries: [{ EventId: `confirmacion-${solicitudes.length}` }] })) } };
      },
      destroy: () => { cerrado = true; }
    }
  });
  const emisor = crearEmisorEventos({ busArn, cliente });
  const primera = await emisor.enviarTareaPublicada(evento);
  const segunda = await emisor.enviarTareaPublicada(evento);
  assert.deepEqual(primera, { evento_id: evento.evento_id, confirmacion_id: "confirmacion-1" });
  assert.deepEqual(segunda, { evento_id: evento.evento_id, confirmacion_id: "confirmacion-2" });
  assert.equal(solicitudes.length, 2);
  emisor.cerrar();
  assert.equal(cerrado, true);
});

test("Exige un bus explicito de Ohio antes de llamar al servicio", async () => {
  let llamadas = 0;
  const cliente = { send: async () => { llamadas++; } };
  for (const configuracion of [null, "", "default", "https://ejemplo.invalid", busArn.replace("us-east-2", "us-east-1"), busArn.replace("123456789012", "123"), `${busArn}\n`, `${busArn}/otra-ruta`]) {
    await assert.rejects(crearEmisorEventos({ busArn: configuracion, cliente }).enviarTareaPublicada(evento), /bus de eventos/);
  }
  assert.equal(llamadas, 0);
});

test("No acepta mensajes, destinatarios ni identificadores invalidos en el evento", async () => {
  let llamadas = 0;
  const emisor = crearEmisorEventos({ busArn, cliente: { send: async () => { llamadas++; } } });
  for (const contenido of [null, [], {}, { ...evento, evento_id: "invalido" }, { ...evento, institucion_id: "invalido" }, { ...evento, tarea_id: "invalido" }, { ...evento, mensaje: "Contenido elegido" }, { ...evento, destinatario_id: evento.tarea_id }]) await assert.rejects(emisor.enviarTareaPublicada(contenido), /datos del evento/);
  assert.equal(llamadas, 0);
});

test("No considera confirmado un evento si la respuesta contiene errores o esta incompleta", async () => {
  for (const respuesta of [{}, { FailedEntryCount: 1, Entries: [{ ErrorCode: "InternalFailure", ErrorMessage: "detalle privado" }] }, { FailedEntryCount: 0, Entries: [] }, { FailedEntryCount: 0, Entries: [{}] }, { FailedEntryCount: 0, Entries: [{ EventId: " " }] }, { FailedEntryCount: 0, Entries: [{ EventId: "id", ErrorCode: "Error" }] }, { FailedEntryCount: 0, Entries: [{ EventId: "uno" }, { EventId: "dos" }] }]) {
    const emisor = crearEmisorEventos({ busArn, cliente: { send: async (comando, opciones) => { assert.ok(opciones.abortSignal instanceof AbortSignal); return respuesta; } } });
    await assert.rejects(emisor.enviarTareaPublicada(evento), error => error.message === "EventBridge no confirmo la recepcion del evento.");
  }
});

test("Un fallo del servicio permite reintentar conservando el identificador del evento", async () => {
  const identificadores = [];
  const emisor = crearEmisorEventos({ busArn, cliente: { send: async comando => {
    identificadores.push(JSON.parse(comando.input.Entries[0].Detail).evento_id);
    if (identificadores.length === 1) throw new Error("Servicio no disponible");
    return { FailedEntryCount: 0, Entries: [{ EventId: "confirmado" }] };
  } } });
  await assert.rejects(emisor.enviarTareaPublicada(evento), /Servicio no disponible/);
  assert.equal((await emisor.enviarTareaPublicada(evento)).evento_id, evento.evento_id);
  assert.deepEqual(identificadores, [evento.evento_id, evento.evento_id]);
});
