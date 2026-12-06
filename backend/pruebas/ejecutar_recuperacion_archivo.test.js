const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtemp, writeFile, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { leerRegistroFallido, ejecutarRecuperacionArchivo } = require("../src/ejecutar_recuperacion_archivo");
const { crearRecuperadorArchivos } = require("../src/recuperar_archivos_fallidos");

async function temporal(t) {
  const carpeta = await mkdtemp(join(tmpdir(), "lms-recuperacion-"));
  t.after(() => rm(carpeta, { recursive: true, force: true }));
  return join(carpeta, "registro.json");
}

test("Lee un registro UTF-8 con marca inicial sin modificar el archivo", async t => {
  const ruta = await temporal(t);
  const contenido = '\uFEFF{"version":"1.0","dato":"revision"}';
  await writeFile(ruta, contenido);
  assert.deepEqual(await leerRegistroFallido(ruta), { version: "1.0", dato: "revision" });
  assert.equal(await readFile(ruta, "utf8"), contenido);
});

test("Rechaza registros vacios, demasiado grandes, JSON invalido y UTF-8 invalido", async t => {
  const ruta = await temporal(t);
  for (const contenido of ["", Buffer.alloc(1024 * 1024 + 1), "{invalido", Buffer.from([0xff])]) {
    await writeFile(ruta, contenido);
    await assert.rejects(leerRegistroFallido(ruta));
  }
});

test("Exige un solo archivo antes de leer o ejecutar la recuperacion", async () => {
  let accesos = 0;
  for (const argumentos of [[], ["a", "b"], [""], ["   "], [null], null]) {
    await assert.rejects(ejecutarRecuperacionArchivo({ argumentos, leer: async () => { accesos++; } }), /unico registro/);
  }
  assert.equal(accesos, 0);
});

test("Integra la lectura y la validacion con un procesador simulado", async t => {
  const ruta = await temporal(t);
  const bucket = "materiales-prueba";
  const arnFuncion = "arn:aws:lambda:us-east-2:123456789012:function:lms-global08-procesador-archivos-pruebas";
  const id = "00000000-0000-4000-8000-000000000001";
  const registro = {
    version: "1.0",
    requestContext: { functionArn: arnFuncion, condition: "RetriesExhausted" },
    requestPayload: { Records: [{
      eventSource: "aws:s3", awsRegion: "us-east-2", eventVersion: "2.1", eventName: "ObjectCreated:Put",
      s3: { bucket: { name: bucket, arn: `arn:aws:s3:::${bucket}` }, object: {
        key: `instituciones/${id}/cursos/${id}/archivos/${id}`, size: 2048, sequencer: "A1"
      } }
    }] }
  };
  await writeFile(ruta, JSON.stringify(registro));
  let procesados = 0;
  const resultado = await ejecutarRecuperacionArchivo({
    argumentos: [ruta], arnFuncion, bucket,
    crearRecuperador: opciones => crearRecuperadorArchivos({ ...opciones, atender: async evento => {
      procesados++;
      assert.deepEqual(evento, registro.requestPayload);
      return { disponibles: 1, ya_disponibles: 0, ignorados: 0 };
    } })
  });
  assert.equal(resultado.disponibles, 1);
  assert.equal(procesados, 1);
  assert.deepEqual(JSON.parse(await readFile(ruta, "utf8")), registro);
});

test("Conserva el registro y propaga el fallo cuando la recuperacion no termina", async t => {
  const ruta = await temporal(t);
  const contenido = '{"version":"1.0"}';
  const error = new Error("Servicio no disponible");
  await writeFile(ruta, contenido);
  await assert.rejects(ejecutarRecuperacionArchivo({
    argumentos: [ruta], crearRecuperador: () => async () => { throw error; }
  }), recibido => recibido === error);
  assert.equal(await readFile(ruta, "utf8"), contenido);
});
