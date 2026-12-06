const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearRecuperadorArchivos } = require("../src/recuperar_archivos_fallidos");

const bucket = "materiales-prueba";
const arnFuncion = "arn:aws:lambda:us-east-2:123456789012:function:lms-global08-procesador-archivos-pruebas";
const id = "00000000-0000-4000-8000-000000000001";
function fallo() {
  return {
    version: "1.0",
    requestContext: { functionArn: `${arnFuncion}:$LATEST`, condition: "RetriesExhausted" },
    requestPayload: { Records: [{
      eventSource: "aws:s3", awsRegion: "us-east-2", eventVersion: "2.1", eventName: "ObjectCreated:Put",
      s3: { bucket: { name: bucket, arn: `arn:aws:s3:::${bucket}` }, object: {
        key: `instituciones/${id}/cursos/${id}/archivos/${id}`, size: 2048, sequencer: "A1"
      } }
    }] }
  };
}

test("Recupera el evento original y conserva el resumen del procesador", async () => {
  const registro = fallo();
  const resumen = { disponibles: 1, ya_disponibles: 0, ignorados: 0 };
  const recuperar = crearRecuperadorArchivos({ arnFuncion, bucket, atender: async evento => {
    assert.equal(evento, registro.requestPayload);
    return resumen;
  } });
  assert.equal(await recuperar(registro), resumen);
  registro.requestContext = { functionArn: arnFuncion, condition: "EventAgeExceeded" };
  assert.equal(await recuperar(registro), resumen);
});

test("Rechaza otros procesadores, cuentas, versiones y condiciones antes de procesar", async () => {
  let intentos = 0;
  const recuperar = crearRecuperadorArchivos({ arnFuncion, bucket, atender: async () => { intentos++; } });
  const otros = [null, {}, { ...fallo(), version: "2.0" }];
  for (const cambio of [
    { functionArn: arnFuncion.replace("123456789012", "999999999999") },
    { functionArn: arnFuncion.replace("pruebas", "produccion") },
    { functionArn: `${arnFuncion}:otra-version` },
    { condition: "Success" }, { condition: "RecursiveInvocation" }
  ]) {
    const registro = fallo();
    Object.assign(registro.requestContext, cambio);
    otros.push(registro);
  }
  for (const registro of otros) await assert.rejects(recuperar(registro), /fallo recuperable/);
  assert.equal(intentos, 0);
});

test("Valida el lote completo y rechaza pruebas antes de recuperar archivos", async () => {
  let intentos = 0;
  const recuperar = crearRecuperadorArchivos({ arnFuncion, bucket, atender: async () => { intentos++; } });
  const registro = fallo();
  const ajeno = structuredClone(registro.requestPayload.Records[0]);
  ajeno.s3.bucket.name = "otro-bucket";
  registro.requestPayload.Records.push(ajeno);
  await assert.rejects(recuperar(registro), /carga valida/);
  registro.requestPayload = { Service: "Amazon S3", Event: "s3:TestEvent", Bucket: bucket };
  await assert.rejects(recuperar(registro), /no requieren recuperacion/);
  assert.equal(intentos, 0);
});

test("Propaga los errores del procesador para conservar el fallo pendiente", async () => {
  const error = new Error("Base de datos no disponible");
  const recuperar = crearRecuperadorArchivos({ arnFuncion, bucket, atender: async () => { throw error; } });
  await assert.rejects(recuperar(fallo()), recibido => recibido === error);
});

test("Rechaza configuraciones invalidas sin ejecutar la recuperacion", async () => {
  for (const configuracion of [
    {}, { arnFuncion: arnFuncion.replace("us-east-2", "us-east-1") },
    { arnFuncion, atender: null }, { arnFuncion, bucket: "lms-terraform-state-grupo8" }
  ]) {
    const recuperar = crearRecuperadorArchivos({ bucket, ...configuracion });
    await assert.rejects(recuperar(fallo()), /configuracion|no esta configurado/);
  }
});
