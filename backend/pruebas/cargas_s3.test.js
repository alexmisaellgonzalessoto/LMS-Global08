const assert = require("node:assert/strict");
const { test } = require("node:test");
const { S3Client } = require("@aws-sdk/client-s3");
const { crearCargasS3 } = require("../src/cargas_s3");

const archivo = {
  clave_objeto: "instituciones/00000000-0000-4000-8000-000000000001/cursos/00000000-0000-4000-8000-000000000002/archivos/00000000-0000-4000-8000-000000000003",
  tipo_contenido: "application/pdf",
  tamano_bytes: "2048"
};

test("Firma una carga de cinco minutos en Ohio vinculando clave, tipo, tamano y no sobrescritura", async t => {
  const cliente = new S3Client({
    region: "us-east-2",
    credentials: { accessKeyId: "identificador-ficticio", secretAccessKey: "clave-ficticia-para-pruebas" },
    requestChecksumCalculation: "WHEN_REQUIRED",
    requestHandler: { handle: async () => { throw new Error("La prueba no debe enviar solicitudes a AWS."); }, destroy() {} }
  });
  const cargas = crearCargasS3({ bucket: "materiales-prueba", cliente });
  t.after(() => cargas.cerrar());
  const carga = await cargas.firmar(archivo);
  assert.equal(carga.metodo, "PUT");
  assert.equal(carga.vence_en_segundos, 300);
  assert.deepEqual(carga.encabezados, { "Content-Type": "application/pdf", "Content-Length": "2048", "If-None-Match": "*" });
  const url = new URL(carga.url);
  assert.equal(url.protocol, "https:");
  assert.equal(url.hostname, "materiales-prueba.s3.us-east-2.amazonaws.com");
  assert.equal(decodeURIComponent(url.pathname), `/${archivo.clave_objeto}`);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.ok(url.searchParams.get("X-Amz-Credential").includes("/us-east-2/s3/aws4_request"));
  const encabezados = url.searchParams.get("X-Amz-SignedHeaders").split(";");
  for (const encabezado of ["content-type", "content-length", "if-none-match", "host"]) assert.ok(encabezados.includes(encabezado));
  assert.ok(url.searchParams.get("X-Amz-Signature"));
});

test("Rechaza almacenamiento ausente, el bucket de estado y datos de carga invalidos antes de firmar", async () => {
  for (const bucket of ["", "https://otro.invalid", "lms-terraform-state-grupo8"]) {
    await assert.rejects(crearCargasS3({ bucket }).firmar(archivo), /no esta configurado/);
  }
  const cargas = crearCargasS3({ bucket: "materiales-prueba" });
  for (const datos of [null, { ...archivo, clave_objeto: "otra/clave" }, { ...archivo, tamano_bytes: "0" }, { ...archivo, tamano_bytes: "1.5" }, { ...archivo, tamano_bytes: "9007199254740992" }]) {
    await assert.rejects(cargas.firmar(datos), /no son validos/);
  }
  cargas.cerrar();
});
