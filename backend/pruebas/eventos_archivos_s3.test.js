const assert = require("node:assert/strict");
const { test } = require("node:test");
const { interpretarEventosArchivos } = require("../src/eventos_archivos_s3");

const bucket = "materiales-prueba";
const institucion = "00000000-0000-4000-8000-000000000001";
const recurso = "00000000-0000-4000-8000-000000000002";
const archivo = "00000000-0000-4000-8000-000000000003";
const clave = `instituciones/${institucion}/cursos/${recurso}/archivos/${archivo}`;
function registro() {
  return {
    eventSource: "aws:s3", awsRegion: "us-east-2", eventVersion: "2.1", eventName: "ObjectCreated:Put",
    s3: { bucket: { name: bucket, arn: `arn:aws:s3:::${bucket}` }, object: { key: encodeURIComponent(clave), size: 2048, sequencer: "00AF", versionId: "version-prueba" } }
  };
}
const interpretar = registros => interpretarEventosArchivos({ Records: registros }, { bucket });

test("Extrae los identificadores de materiales y entregas sin conservar datos ajenos", () => {
  const curso = registro();
  curso.requestParameters = { sourceIPAddress: "dato-no-necesario" };
  const entrega = registro();
  entrega.eventVersion = "2.7";
  entrega.s3.object.key = clave.replace("/cursos/", "/entregas/");
  delete entrega.s3.object.versionId;
  const resultado = interpretar([curso, entrega]);
  assert.deepEqual(resultado[0], {
    bucket, clave_objeto: clave, institucion_id: institucion, tipo_recurso: "cursos",
    recurso_id: recurso, archivo_id: archivo, tamano_bytes: 2048, secuencia: "00AF", version_id: "version-prueba"
  });
  assert.equal(resultado[1].tipo_recurso, "entregas");
  assert.equal(resultado[1].version_id, null);
});

test("Rechaza otros servicios, regiones, buckets, operaciones y versiones incompatibles", () => {
  const cambios = [
    r => { r.eventSource = "otro"; }, r => { r.awsRegion = "us-east-1"; },
    r => { r.eventName = "ObjectRemoved:Delete"; }, r => { r.eventName = "ObjectCreated:Copy"; },
    r => { r.eventVersion = "3.1"; }, r => { r.eventVersion = "2.0"; },
    r => { r.s3.bucket.name = "otro-bucket"; }, r => { r.s3.bucket.arn = "arn:aws:s3:::otro-bucket"; }
  ];
  for (const cambiar of cambios) {
    const r = registro();
    cambiar(r);
    assert.throws(() => interpretar([r]), /carga valida/);
  }
});

test("Rechaza rutas externas, dobles codificaciones y metadatos invalidos", () => {
  for (const key of ["../archivo", clave + "/extra", clave.replace("/cursos/", "/otros/"), encodeURIComponent(encodeURIComponent(clave)), "%ZZ", clave + "+"]) {
    const r = registro();
    r.s3.object.key = key;
    assert.throws(() => interpretar([r]), /ruta|codificacion/);
  }
  for (const dato of [{ size: 0 }, { size: "10" }, { size: Number.MAX_SAFE_INTEGER + 1 }, { sequencer: "ZZ" }, { versionId: "invalido\n" }]) {
    const r = registro();
    Object.assign(r.s3.object, dato);
    assert.throws(() => interpretar([r]), /carga valida/);
  }
});

test("Valida el lote completo y nunca acepta el bucket de estado", () => {
  for (const evento of [null, {}, { Records: [] }, { Records: [null] }, { Records: Array(101).fill(registro()) }]) {
    assert.throws(() => interpretarEventosArchivos(evento, { bucket }));
  }
  assert.throws(() => interpretarEventosArchivos({ Records: [registro()] }, { bucket: "lms-terraform-state-grupo8" }), /no esta configurado/);
  const segundo = registro();
  segundo.s3.object.key = "fuera/del/lms";
  assert.throws(() => interpretar([registro(), segundo]), /ruta/);
});
