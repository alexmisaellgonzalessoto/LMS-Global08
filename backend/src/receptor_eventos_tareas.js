const { ejecutarPublicacionEventos } = require("./publicar_eventos_tareas");
const { crearPoolAvisos } = require("./pool_avisos");
const { crearEmisorEventos } = require("./emisor_eventos");

function crearAtendedorEventosTareas({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.EVENTOS_LIMITE === undefined ? 10 : Number(process.env.EVENTOS_LIMITE),
  abrirPool = crearPoolAvisos,
  crearEmisor = crearEmisorEventos
} = {}) {
  return async evento => {
    if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
        !Number.isInteger(limite) || limite < 1 || limite > 10) {
      throw new Error("La configuracion de eventos de tareas de la institucion no es valida.");
    }
    if (!evento || typeof evento !== "object" || Array.isArray(evento) ||
        Object.keys(evento).length !== 1 || evento.institucion_id !== institucionId) {
      throw new Error("El envio de eventos no corresponde a la institucion configurada.");
    }
    return ejecutarPublicacionEventos({ institucionId, limite, abrirPool, crearEmisor });
  };
}

const atenderEvento = crearAtendedorEventosTareas();

module.exports = { crearAtendedorEventosTareas, atenderEvento };
