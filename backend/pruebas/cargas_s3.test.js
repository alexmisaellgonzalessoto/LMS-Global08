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

test("Comprueba los metadatos del objeto mediante HeadObject sin descargarlo", async () => {
  const solicitudes = [];
  let respuesta = { ContentLength: 2048, ContentType: "application/pdf" };
  const cliente = { send: async (comando, opciones) => { solicitudes.push({ comando, opciones }); return respuesta; }, destroy() {} };
  const cargas = crearCargasS3({ bucket: "materiales-prueba", cliente });
  assert.equal(await cargas.comprobar(archivo), true);
  assert.equal(solicitudes[0].comando.constructor.name, "HeadObjectCommand");
  assert.deepEqual(solicitudes[0].comando.input, { Bucket: "materiales-prueba", Key: archivo.clave_objeto });
  assert.ok(solicitudes[0].opciones.abortSignal instanceof AbortSignal);
  for (const datos of [{ ContentLength: 1, ContentType: "application/pdf" }, { ContentLength: 2048, ContentType: "text/plain" }, {}, { ContentLength: 2048.5, ContentType: "application/pdf" }]) {
    respuesta = datos;
    await assert.rejects(cargas.comprobar(archivo), error => error.estado === 409);
  }
  cargas.cerrar();
});

test("Distingue objetos ausentes de errores de permisos o conexion", async () => {
  let error = Object.assign(new Error("No encontrado"), { $metadata: { httpStatusCode: 404 } });
  const cliente = { send: async () => { throw error; }, destroy() {} };
  const cargas = crearCargasS3({ bucket: "materiales-prueba", cliente });
  await assert.rejects(cargas.comprobar(archivo), resultado => resultado.estado === 409);
  for (const fallo of [Object.assign(new Error("Sin permiso"), { $metadata: { httpStatusCode: 403 } }), new Error("Sin conexion")]) {
    error = fallo;
    await assert.rejects(cargas.comprobar(archivo), resultado => resultado === fallo && resultado.estado === undefined);
  }
  cargas.cerrar();
});

test("Firma la descarga como adjunto con nombre original, vencimiento y sin solicitudes a AWS", async t => {
  const cliente = new S3Client({
    region: "us-east-2",
    credentials: { accessKeyId: "identificador-ficticio", secretAccessKey: "clave-ficticia-para-pruebas" },
    requestHandler: { handle: async () => { throw new Error("La prueba no debe enviar solicitudes a AWS."); }, destroy() {} }
  });
  const cargas = crearCargasS3({ bucket: "materiales-prueba", cliente });
  t.after(() => cargas.cerrar());
  const descarga = await cargas.descargar({ ...archivo, nombre_original: "Guía 'Juan' (1).pdf" });
  assert.equal(descarga.metodo, "GET");
  assert.equal(descarga.vence_en_segundos, 300);
  const url = new URL(descarga.url);
  assert.equal(url.hostname, "materiales-prueba.s3.us-east-2.amazonaws.com");
  assert.equal(decodeURIComponent(url.pathname), `/${archivo.clave_objeto}`);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "300");
  assert.equal(url.searchParams.get("response-content-type"), "application/octet-stream");
  assert.equal(url.searchParams.get("response-cache-control"), "private, no-store");
  assert.equal(url.searchParams.get("response-content-disposition"), "attachment; filename=\"archivo\"; filename*=UTF-8''Gu%C3%ADa%20%27Juan%27%20%281%29.pdf");
  assert.ok(url.searchParams.get("X-Amz-Signature"));
  for (const nombre of ["", " ", "archivo\r\nOtro: valor.pdf", "x".repeat(256)]) {
    await assert.rejects(cargas.descargar({ ...archivo, nombre_original: nombre }), /nombre del archivo no es valido/);
  }
});

test("Firma adjuntos de entregas con una duracion reducida y rechaza vencimientos invalidos", async t => {
  const cliente = new S3Client({
    region: "us-east-2",
    credentials: { accessKeyId: "identificador-ficticio", secretAccessKey: "clave-ficticia-para-pruebas" },
    requestChecksumCalculation: "WHEN_REQUIRED",
    requestHandler: { handle: async () => { throw new Error("La prueba no debe enviar solicitudes a AWS."); }, destroy() {} }
  });
  const cargas = crearCargasS3({ bucket: "materiales-prueba", cliente });
  t.after(() => cargas.cerrar());
  const adjunto = { ...archivo, clave_objeto: archivo.clave_objeto.replace("/cursos/", "/entregas/"), vence_en_segundos: 60 };
  const carga = await cargas.firmar(adjunto);
  const url = new URL(carga.url);
  assert.equal(decodeURIComponent(url.pathname), `/${adjunto.clave_objeto}`);
  assert.equal(carga.vence_en_segundos, 60);
  assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
  assert.ok(url.searchParams.get("X-Amz-SignedHeaders").includes("if-none-match"));
  for (const duracion of [0, -1, 301, 1.5, "60"]) {
    await assert.rejects(cargas.firmar({ ...adjunto, vence_en_segundos: duracion }), /vencimiento de la carga no es valido/);
  }
});
