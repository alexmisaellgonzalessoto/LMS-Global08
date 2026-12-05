const { ejecutarEnvioNotificaciones } = require("./enviar_notificaciones");
const { crearPoolAvisos } = require("./pool_avisos");
const { crearPublicadorSns } = require("./publicador_sns");

function crearAtendedorNotificaciones({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.NOTIFICACIONES_LIMITE === undefined ? 10 : Number(process.env.NOTIFICACIONES_LIMITE),
  abrirPool = crearPoolAvisos,
  crearPublicador = crearPublicadorSns
} = {}) {
  return async evento => {
    if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
        !Number.isInteger(limite) || limite < 1 || limite > 10) {
      throw new Error("La configuracion de notificaciones de la institucion no es valida.");
    }
    if (!evento || typeof evento !== "object" || Array.isArray(evento) ||
        Object.keys(evento).length !== 1 || evento.institucion_id !== institucionId) {
      throw new Error("La notificacion no corresponde a la institucion configurada.");
    }
    return ejecutarEnvioNotificaciones({ institucionId, limite, abrirPool, crearPublicador });
  };
}

const atenderEvento = crearAtendedorNotificaciones();

module.exports = { crearAtendedorNotificaciones, atenderEvento };
