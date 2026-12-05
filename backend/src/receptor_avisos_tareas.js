const { crearPool } = require("./base_datos");
const { registrarAvisosTareaPublicada } = require("./avisos_tareas");
const { crearPoolAvisos } = require("./pool_avisos");

function crearReceptorAvisosTareas({ cuentaId = process.env.AWS_ACCOUNT_ID, abrirPool = crearPool } = {}) {
  let pool;
  return {
    async recibir(evento) {
      if (typeof cuentaId !== "string" || !/^[0-9]{12}$/.test(cuentaId)) throw new Error("La cuenta de eventos del proyecto no esta configurada.");
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const detalle = evento?.detail;
      const campos = ["institucion_id", "evento_id", "tarea_id"];
      if (!evento || typeof evento !== "object" || Array.isArray(evento) || evento.version !== "0" || evento.account !== cuentaId ||
          evento.region !== "us-east-2" || evento.source !== "lms.tareas" || evento["detail-type"] !== "tarea_publicada" ||
          typeof evento.id !== "string" || !uuid.test(evento.id) || !detalle || typeof detalle !== "object" || Array.isArray(detalle) ||
          Object.keys(detalle).some(campo => !campos.includes(campo)) || campos.some(campo => typeof detalle[campo] !== "string" || !uuid.test(detalle[campo]))) {
        throw new Error("El evento recibido de tarea publicada no es valido.");
      }
      pool ||= await abrirPool();
      const resultado = await registrarAvisosTareaPublicada(pool, detalle);
      return resultado || { creadas: 0 };
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

function crearAtendedorAvisosTareas({ cuentaId = process.env.AWS_ACCOUNT_ID, abrirPool = crearPoolAvisos } = {}) {
  return async evento => {
    const receptor = crearReceptorAvisosTareas({ cuentaId, abrirPool });
    let fallo;
    try {
      return await receptor.recibir(evento);
    } catch (error) {
      fallo = error;
      throw error;
    } finally {
      try {
        await receptor.cerrar();
      } catch (error) {
        if (!fallo) throw error;
      }
    }
  };
}

const atenderEvento = crearAtendedorAvisosTareas();

module.exports = { crearReceptorAvisosTareas, crearAtendedorAvisosTareas, atenderEvento };
