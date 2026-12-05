const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearConfiguracion } = require("../src/base_datos");
const { crearPoolAvisos } = require("../src/pool_avisos");
const { crearAtendedorAvisosTareas } = require("../src/receptor_avisos_tareas");

const configuracion = {
  AWS_ACCOUNT_ID: "123456789012", DB_SECRET_ARN: "arn:aws:secretsmanager:us-east-2:123456789012:secret:prueba-Ab12Cd",
  DB_HOST: "aurora.prueba.invalid", DB_NAME: "lms", DB_PORT: "5432", DB_CA_CERT: "certificado-simulado",
  DB_USER: "usuario-no-utilizado", DB_PASSWORD: "clave-no-utilizada", DB_POOL_MAX: "10"
};

test("Combina el secreto con la configuracion TLS sin modificar las variables originales", async () => {
  const antes = { ...configuracion };
  let cerrado = false;
  const pool = { end: async () => {} };
  const resultado = await crearPoolAvisos({
    configuracion,
    crearLector: opciones => {
      assert.deepEqual(opciones, { cuentaId: configuracion.AWS_ACCOUNT_ID, secretoArn: configuracion.DB_SECRET_ARN });
      return { leer: async () => ({ DB_USER: "lms_avisos", DB_PASSWORD: "clave-simulada" }), cerrar: () => { cerrado = true; } };
    },
    abrirPool: opciones => {
      assert.equal(cerrado, true);
      const conexion = crearConfiguracion(opciones);
      assert.equal(conexion.user, "lms_avisos");
      assert.equal(conexion.password, "clave-simulada");
      assert.equal(conexion.host, configuracion.DB_HOST);
      assert.equal(conexion.database, "lms");
      assert.equal(conexion.max, 1);
      assert.equal(conexion.application_name, "avisos");
      assert.deepEqual(conexion.ssl, { ca: configuracion.DB_CA_CERT, rejectUnauthorized: true });
      return pool;
    }
  });
  assert.equal(resultado, pool);
  assert.deepEqual(configuracion, antes);
});

test("Valida host y certificado antes de recuperar credenciales", async () => {
  let lecturas = 0;
  for (const campo of ["DB_HOST", "DB_NAME", "DB_CA_CERT"]) await assert.rejects(crearPoolAvisos({ configuracion: { ...configuracion, [campo]: "" }, crearLector: () => { lecturas++; } }), /Falta configurar/);
  assert.equal(lecturas, 0);
});

test("Un fallo de lectura cierra el cliente y no abre conexiones PostgreSQL", async () => {
  let cerrado = false;
  let aperturas = 0;
  await assert.rejects(crearPoolAvisos({ configuracion, crearLector: () => ({ leer: async () => { throw new Error("No se pudo leer el secreto"); }, cerrar: () => { cerrado = true; } }), abrirPool: () => { aperturas++; } }), /No se pudo leer/);
  assert.equal(cerrado, true);
  assert.equal(aperturas, 0);
});

test("Cada apertura obtiene la version actual y no conserva una clave anterior", async () => {
  let version = 0;
  const claves = [];
  const opciones = { configuracion, crearLector: () => ({ leer: async () => ({ DB_USER: "lms_avisos", DB_PASSWORD: `clave-simulada-${++version}` }), cerrar: () => {} }), abrirPool: datos => { claves.push(datos.DB_PASSWORD); return {}; } };
  await crearPoolAvisos(opciones);
  await crearPoolAvisos(opciones);
  assert.deepEqual(claves, ["clave-simulada-1", "clave-simulada-2"]);
});

const evento = {
  version: "0", account: "123456789012", region: "us-east-2", source: "lms.tareas", "detail-type": "tarea_publicada",
  id: "00000000-0000-4000-8000-000000000099",
  detail: { institucion_id: "00000000-0000-4000-8000-000000000001", evento_id: "00000000-0000-4000-8000-000000000002", tarea_id: "00000000-0000-4000-8000-000000000003" }
};

test("El atendedor espera la apertura asincrona y cierra cada pool al terminar", async () => {
  let aperturas = 0;
  let cierres = 0;
  let liberaciones = 0;
  const atender = crearAtendedorAvisosTareas({ cuentaId: evento.account, abrirPool: async () => {
    aperturas++;
    return { connect: async () => ({ query: async () => ({ rows: [] }), release: () => { liberaciones++; } }), end: async () => { cierres++; } };
  } });
  assert.deepEqual(await atender(evento), { creadas: 0 });
  assert.deepEqual(await atender(evento), { creadas: 0 });
  assert.equal(aperturas, 2);
  assert.equal(cierres, 2);
  assert.equal(liberaciones, 2);
  await assert.rejects(atender({}), /evento recibido/);
  assert.equal(aperturas, 2);
});

test("El atendedor conserva el fallo original y cierra el pool aunque falle el procesamiento", async () => {
  const fallo = new Error("Fallo de conexion original");
  let cerrado = false;
  const atender = crearAtendedorAvisosTareas({ cuentaId: evento.account, abrirPool: async () => ({ connect: async () => { throw fallo; }, end: async () => { cerrado = true; throw new Error("Fallo de cierre"); } }) });
  await assert.rejects(atender(evento), error => error === fallo);
  assert.equal(cerrado, true);
});
