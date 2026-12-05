const { crearPool } = require("./base_datos");
const { crearEmisorEventos } = require("./emisor_eventos");
const { enviarEventosTareasPendientes } = require("./envio_eventos_pendientes");

async function ejecutarPublicacionEventos({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.EVENTOS_LIMITE === undefined ? 10 : Number(process.env.EVENTOS_LIMITE),
  abrirPool = crearPool,
  crearEmisor = crearEmisorEventos
} = {}) {
  if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
      !Number.isInteger(limite) || limite < 1 || limite > 10) {
    throw new Error("Configure una institucion valida y un limite de entre uno y diez eventos.");
  }
  let pool;
  let emisor;
  let resultado;
  let fallo;
  try {
    emisor = crearEmisor();
    pool = await abrirPool();
    resultado = await enviarEventosTareasPendientes(pool, institucionId, emisor, limite);
  } catch (error) {
    fallo = error;
  } finally {
    const cierres = await Promise.allSettled([
      Promise.resolve().then(() => pool?.end()),
      Promise.resolve().then(() => emisor?.cerrar())
    ]);
    fallo ||= cierres.find(cierre => cierre.status === "rejected")?.reason;
  }
  if (fallo) throw fallo;
  return resultado;
}

if (require.main === module) {
  ejecutarPublicacionEventos().then(resultado => {
    console.log(JSON.stringify(resultado));
  }).catch(() => {
    console.error("No se pudieron enviar los eventos pendientes.");
    process.exitCode = 1;
  });
}

module.exports = { ejecutarPublicacionEventos };
