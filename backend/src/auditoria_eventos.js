const { interpretarHorario } = require("./horarios");

function crearAuditorEventos({ cuentaId = process.env.AWS_ACCOUNT_ID, escribir = linea => console.log(linea), reloj = () => new Date() } = {}) {
  return {
    async recibir(evento) {
      if (typeof cuentaId !== "string" || !/^[0-9]{12}$/.test(cuentaId)) throw new Error("La cuenta de auditoria no esta configurada.");
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const detalle = evento?.detail;
      const campos = ["institucion_id", "evento_id", "tarea_id"];
      const fechaEvento = interpretarHorario(evento?.time);
      if (!evento || typeof evento !== "object" || Array.isArray(evento) || evento.version !== "0" || evento.account !== cuentaId ||
          evento.region !== "us-east-2" || evento.source !== "lms.tareas" || evento["detail-type"] !== "tarea_publicada" ||
          typeof evento.id !== "string" || !uuid.test(evento.id) || !fechaEvento ||
          !detalle || typeof detalle !== "object" || Array.isArray(detalle) || Object.keys(detalle).some(campo => !campos.includes(campo)) ||
          campos.some(campo => typeof detalle[campo] !== "string" || !uuid.test(detalle[campo]))) {
        throw new Error("El evento de auditoria no es valido.");
      }
      const ahora = reloj();
      if (!(ahora instanceof Date) || !Number.isFinite(ahora.getTime())) throw new Error("La fecha del registro de auditoria no es valida.");
      await escribir(JSON.stringify({
        accion: "tarea_publicada",
        evento_id: detalle.evento_id,
        transporte_id: evento.id,
        institucion_id: detalle.institucion_id,
        tarea_id: detalle.tarea_id,
        fecha_evento: fechaEvento.toISOString(),
        registrado_en: ahora.toISOString()
      }));
      return { registrado: true };
    }
  };
}

const auditor = crearAuditorEventos();

async function atenderEvento(evento) {
  return auditor.recibir(evento);
}

module.exports = { crearAuditorEventos, atenderEvento };
