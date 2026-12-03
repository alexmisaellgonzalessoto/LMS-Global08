const { Pool } = require("pg");

function crearConfiguracion(configuracion = process.env) {
  const campos = ["DB_HOST", "DB_NAME", "DB_USER", "DB_PASSWORD", "DB_CA_CERT"];

  for (const campo of campos) {
    if (typeof configuracion[campo] !== "string" || !configuracion[campo].trim()) {
      throw new Error(`Falta configurar ${campo} para la conexion a PostgreSQL.`);
    }
  }

  const puerto = Number(configuracion.DB_PORT || 5432);
  const maximo = Number(configuracion.DB_POOL_MAX || 5);

  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
    throw new Error("El puerto de PostgreSQL debe ser un entero entre 1 y 65535.");
  }

  if (!Number.isInteger(maximo) || maximo < 1 || maximo > 10) {
    throw new Error("El conjunto de conexiones debe permitir entre 1 y 10 conexiones.");
  }

  return {
    host: configuracion.DB_HOST,
    database: configuracion.DB_NAME,
    user: configuracion.DB_USER,
    password: configuracion.DB_PASSWORD,
    port: puerto,
    ssl: { ca: configuracion.DB_CA_CERT, rejectUnauthorized: true },
    max: maximo,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    query_timeout: 10000,
    statement_timeout: 10000,
    application_name: configuracion.SERVICIO || "lms"
  };
}

function crearPool(configuracion = process.env) {
  const conexiones = new Pool(crearConfiguracion(configuracion));
  conexiones.on("error", () => {
    console.error("Se perdio una conexion inactiva con PostgreSQL.");
  });
  return conexiones;
}

module.exports = { crearConfiguracion, crearPool };
