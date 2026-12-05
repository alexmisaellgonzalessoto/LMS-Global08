const { crearPool, crearConfiguracion } = require("./base_datos");
const { crearLectorCredenciales } = require("./credenciales_base_datos");

async function crearPoolAvisos({ configuracion = process.env, crearLector = crearLectorCredenciales, abrirPool = crearPool } = {}) {
  crearConfiguracion({ ...configuracion, DB_USER: "usuario_por_resolver", DB_PASSWORD: "clave_por_resolver", DB_POOL_MAX: "1", SERVICIO: "avisos" });
  const lector = crearLector({ secretoArn: configuracion.DB_SECRET_ARN, cuentaId: configuracion.AWS_ACCOUNT_ID });
  let credenciales;
  try {
    credenciales = await lector.leer();
  } finally {
    lector.cerrar();
  }
  return abrirPool({ ...configuracion, ...credenciales, DB_POOL_MAX: "1", SERVICIO: "avisos" });
}

module.exports = { crearPoolAvisos };
