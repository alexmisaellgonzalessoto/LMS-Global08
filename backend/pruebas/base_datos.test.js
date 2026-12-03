const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearConfiguracion, crearPool } = require("../src/base_datos");

function configuracionPruebas() {
  return {
    DB_HOST: "base-datos.invalid",
    DB_NAME: "lms_pruebas",
    DB_USER: "usuario_pruebas",
    DB_PASSWORD: "valor-exclusivo-de-pruebas",
    DB_CA_CERT: "certificado-exclusivo-de-pruebas"
  };
}

test("La configuracion exige datos de conexion y certificado de confianza", () => {
  for (const campo of Object.keys(configuracionPruebas())) {
    const configuracion = configuracionPruebas();
    delete configuracion[campo];
    assert.throws(() => crearConfiguracion(configuracion), new RegExp(campo));
  }
});

test("La configuracion no permite desactivar la verificacion TLS", () => {
  const configuracion = crearConfiguracion({
    ...configuracionPruebas(),
    PGSSLMODE: "disable",
    DATABASE_URL: "postgres://otro.invalid/base?sslmode=disable"
  });
  assert.equal(configuracion.ssl.rejectUnauthorized, true);
  assert.equal(configuracion.ssl.ca, configuracionPruebas().DB_CA_CERT);
  assert.equal(configuracion.connectionString, undefined);
});

test("Rechaza puertos invalidos antes de intentar conectarse", () => {
  for (const puerto of ["0", "65536", "no-valido", "5432.5"]) {
    assert.throws(() => crearConfiguracion({ ...configuracionPruebas(), DB_PORT: puerto }), /puerto/);
  }
});

test("Limita las conexiones y los tiempos de espera", () => {
  const configuracion = crearConfiguracion(configuracionPruebas());
  assert.equal(configuracion.max, 5);
  assert.ok(configuracion.connectionTimeoutMillis > 0);
  assert.ok(configuracion.query_timeout > 0);
  assert.ok(configuracion.statement_timeout > 0);
  for (const maximo of ["0", "11", "sin-limite"]) {
    assert.throws(() => crearConfiguracion({ ...configuracionPruebas(), DB_POOL_MAX: maximo }), /conexiones/);
  }
});

test("Crear el conjunto no abre conexiones sin solicitar una consulta", async () => {
  const conexiones = crearPool(configuracionPruebas());
  assert.equal(conexiones.totalCount, 0);
  assert.equal(conexiones.waitingCount, 0);
  await conexiones.end();
});
