const { conInstitucion } = require("./transacciones");

async function enviarEventosTareasPendientes(pool, institucionId, emisor, limite = 10) {
  if (!Number.isInteger(limite) || limite < 1 || limite > 10 || !emisor || typeof emisor.enviarTareaPublicada !== "function") {
    throw new Error("Indique un emisor y un limite de entre uno y diez eventos.");
  }
  let enviados = 0;
  for (let indice = 0; indice < limite; indice++) {
    const enviado = await conInstitucion(pool, institucionId, async cliente => {
      const consulta = await cliente.query(`
        SELECT e.id, e.tarea_id FROM eventos_tareas_publicadas e
        JOIN instituciones i ON i.id = e.institucion_id
        WHERE e.institucion_id = $1 AND e.enviado_en IS NULL AND i.activa
        ORDER BY e.creado_en, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED
      `, [institucionId]);
      const evento = consulta.rows[0];
      if (!evento) return false;
      const confirmacion = await emisor.enviarTareaPublicada({ institucion_id: institucionId, evento_id: evento.id, tarea_id: evento.tarea_id });
      if (confirmacion?.evento_id !== evento.id || typeof confirmacion.confirmacion_id !== "string" || !confirmacion.confirmacion_id.trim()) {
        throw new Error("El emisor no confirmo el evento pendiente.");
      }
      const marcado = await cliente.query(`
        UPDATE eventos_tareas_publicadas SET enviado_en = clock_timestamp()
        WHERE institucion_id = $1 AND id = $2 AND enviado_en IS NULL RETURNING id
      `, [institucionId, evento.id]);
      if (marcado.rows.length !== 1) throw new Error("No se pudo registrar el envio del evento.");
      return true;
    });
    if (!enviado) break;
    enviados++;
  }
  return { enviados };
}

module.exports = { enviarEventosTareasPendientes };
