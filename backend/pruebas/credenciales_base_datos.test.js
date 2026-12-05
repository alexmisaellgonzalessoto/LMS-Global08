const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SecretsManagerClient } = require("@aws-sdk/client-secrets-manager");
const { crearLectorCredenciales } = require("../src/credenciales_base_datos");

const cuentaId = "123456789012";
const secretoArn = `arn:aws:secretsmanager:us-east-2:${cuentaId}:secret:prueba/credenciales-Ab12Cd`;

test("Consulta AWSCURRENT usando el SDK sin conectarse a AWS y devuelve solo usuario y clave", async () => {
  let cerrado = false;
  const cliente = new SecretsManagerClient({
    region: "us-east-2", credentials: { accessKeyId: "PRUEBA", secretAccessKey: "prueba-sin-acceso" },
    requestHandler: {
      handle: async solicitud => {
        assert.equal(solicitud.hostname, "secretsmanager.us-east-2.amazonaws.com");
        const cuerpo = JSON.parse(typeof solicitud.body === "string" ? solicitud.body : Buffer.from(solicitud.body).toString("utf8"));
        assert.deepEqual(cuerpo, { SecretId: secretoArn, VersionStage: "AWSCURRENT" });
        return { response: { statusCode: 200, headers: {}, body: Buffer.from(JSON.stringify({ ARN: secretoArn, SecretString: JSON.stringify({ username: "lms_avisos", password: " clave-simulada ", host: "host-no-utilizado.invalid", DB_CA_CERT: "certificado-no-utilizado" }) })) } };
      },
      destroy: () => { cerrado = true; }
    }
  });
  const lector = crearLectorCredenciales({ cuentaId, secretoArn, cliente });
  assert.deepEqual(await lector.leer(), { DB_USER: "lms_avisos", DB_PASSWORD: " clave-simulada " });
  lector.cerrar();
  assert.equal(cerrado, true);
});

test("Rechaza secretos de otra cuenta o region y referencias incompletas antes de consultar", async () => {
  let llamadas = 0;
  const cliente = { send: async () => { llamadas++; } };
  for (const cuenta of [null, "", "123"]) await assert.rejects(crearLectorCredenciales({ cuentaId: cuenta, secretoArn, cliente }).leer(), /no esta configurado/);
  for (const secreto of [null, "", "prueba/credenciales", secretoArn.replace("us-east-2", "us-east-1"), secretoArn.replace(cuentaId, "999999999999"), secretoArn.replace("-Ab12Cd", ""), `${secretoArn}\n`]) await assert.rejects(crearLectorCredenciales({ cuentaId, secretoArn: secreto, cliente }).leer(), /no esta configurado/);
  assert.equal(llamadas, 0);
});

test("Rechaza respuestas ajenas, binarias o JSON incorrecto sin incluir el secreto en el error", async () => {
  for (const resultado of [{ ARN: secretoArn.replace("Ab12Cd", "Ef34Gh"), SecretString: "clave-privada-simulada" }, { ARN: secretoArn, SecretBinary: Buffer.from("clave-privada-simulada") }, { ARN: secretoArn, SecretString: "clave-privada-simulada" }, { ARN: secretoArn, SecretString: "x".repeat(65537) }]) {
    const lector = crearLectorCredenciales({ cuentaId, secretoArn, cliente: { send: async () => resultado } });
    await assert.rejects(lector.leer(), error => error.message === "El secreto de conexion no contiene credenciales validas.");
  }
});

test("No permite usuarios administrativos ni credenciales vacias o invalidas", async () => {
  const entradas = [null, [], {}, { username: "lms_avisos", password: " " }, { username: "lms_avisos", password: "x".repeat(4097) }, { username: "usuario invalido", password: "clave-simulada" }];
  for (const username of ["administrador", "postgres", "admin", "rdsadmin", "rds_superuser", "lms_aplicacion"]) entradas.push({ username, password: "clave-simulada" });
  for (const credenciales of entradas) {
    const lector = crearLectorCredenciales({ cuentaId, secretoArn, cliente: { send: async () => ({ ARN: secretoArn, SecretString: JSON.stringify(credenciales) }) } });
    await assert.rejects(lector.leer(), error => error.message === "El secreto debe contener credenciales de un usuario de aplicacion.");
  }
});

test("Un fallo permite reintentar y no propaga detalles privados del servicio", async () => {
  let intentos = 0;
  const lector = crearLectorCredenciales({ cuentaId, secretoArn, cliente: { send: async (comando, opciones) => {
    assert.ok(opciones.abortSignal instanceof AbortSignal);
    intentos++;
    if (intentos === 1) throw new Error("detalle privado clave-simulada");
    return { ARN: secretoArn, SecretString: JSON.stringify({ username: "lms_avisos", password: "clave-simulada" }) };
  } } });
  await assert.rejects(lector.leer(), error => error.message === "No se pudieron recuperar las credenciales de la aplicacion.");
  assert.equal((await lector.leer()).DB_USER, "lms_avisos");
  assert.equal(intentos, 2);
});
