const { crearPool } = require("./base_datos");
const { crearPublicadorSns } = require("./publicador_sns");
const { enviarNotificacionesPendientes } = require("./envio_notificaciones_pendientes");

async function ejecutarEnvioNotificaciones({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.NOTIFICACIONES_LIMITE === undefined ? 10 : Number(process.env.NOTIFICACIONES_LIMITE),
  abrirPool = crearPool,
  crearPublicador = crearPublicadorSns
} = {}) {
  if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
      !Number.isInteger(limite) || limite < 1 || limite > 10) {
    throw new Error("Configure una institucion valida y un limite de entre una y diez notificaciones.");
  }
  let pool;
  let publicador;
  let resultado;
  let fallo;
  try {
    publicador = crearPublicador();
    pool = await abrirPool();
    resultado = await enviarNotificacionesPendientes(pool, institucionId, publicador, limite);
  } catch (error) {
    fallo = error;
  } finally {
    const cierres = await Promise.allSettled([
      Promise.resolve().then(() => pool?.end()),
      Promise.resolve().then(() => publicador?.cerrar())
    ]);
    fallo ||= cierres.find(cierre => cierre.status === "rejected")?.reason;
  }
  if (fallo) throw fallo;
  return resultado;
}

if (require.main === module) {
  ejecutarEnvioNotificaciones().then(resultado => {
    console.log(JSON.stringify(resultado));
  }).catch(() => {
    console.error("No se pudieron enviar las notificaciones pendientes.");
    process.exitCode = 1;
  });
}

module.exports = { ejecutarEnvioNotificaciones };
