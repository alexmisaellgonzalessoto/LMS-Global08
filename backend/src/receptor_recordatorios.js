const { ejecutarRecordatoriosClases } = require("./ejecutar_recordatorios_clases");
const { crearPoolAvisos } = require("./pool_avisos");

function crearAtendedorRecordatorios({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.RECORDATORIOS_LIMITE === undefined ? 50 : Number(process.env.RECORDATORIOS_LIMITE),
  abrirPool = crearPoolAvisos
} = {}) {
  return async evento => {
    if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
        !Number.isInteger(limite) || limite < 1 || limite > 50) {
      throw new Error("La configuracion de recordatorios de la institucion no es valida.");
    }
    if (!evento || typeof evento !== "object" || Array.isArray(evento) ||
        Object.keys(evento).length !== 1 || evento.institucion_id !== institucionId) {
      throw new Error("El recordatorio no corresponde a la institucion configurada.");
    }
    return ejecutarRecordatoriosClases({ institucionId, limite, abrirPool });
  };
}

const atenderEvento = crearAtendedorRecordatorios();

module.exports = { crearAtendedorRecordatorios, atenderEvento };
