const { conInstitucion } = require("./transacciones");

async function enviarNotificacionesPendientes(pool, institucionId, publicador, limite = 10) {
  if (!Number.isInteger(limite) || limite < 1 || limite > 10 || !publicador || typeof publicador.enviar !== "function") {
    throw new Error("Indique un publicador y un limite de entre una y diez notificaciones.");
  }
  let enviadas = 0;
  for (let indice = 0; indice < limite; indice++) {
    const enviada = await conInstitucion(pool, institucionId, async cliente => {
      const consulta = await cliente.query(`
        SELECT n.id, n.institucion_id, n.destinatario_id, n.titulo, n.mensaje, canal.tema_arn
        FROM notificaciones n
        JOIN canales_notificaciones canal ON canal.institucion_id = n.institucion_id AND canal.usuario_id = n.destinatario_id
        JOIN usuarios u ON u.institucion_id = n.institucion_id AND u.id = n.destinatario_id
        JOIN instituciones i ON i.id = n.institucion_id
        WHERE n.institucion_id = $1 AND canal.habilitado AND u.activo AND i.activa
          AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id AND r.usuario_id = u.id)
          AND NOT EXISTS (SELECT 1 FROM envios_notificaciones e WHERE e.institucion_id = n.institucion_id AND e.notificacion_id = n.id)
        ORDER BY n.creada_en, n.id LIMIT 1 FOR UPDATE OF n, u SKIP LOCKED
      `, [institucionId]);
      const fila = consulta.rows[0];
      if (!fila) return false;
      const { tema_arn: temaArn, ...notificacion } = fila;
      const confirmacion = await publicador.enviar(temaArn, notificacion);
      if (confirmacion?.notificacion_id !== notificacion.id || typeof confirmacion.mensaje_id !== "string" || !confirmacion.mensaje_id.trim() || confirmacion.mensaje_id.length > 100) {
        throw new Error("SNS no confirmo la notificacion pendiente.");
      }
      await cliente.query("INSERT INTO envios_notificaciones (institucion_id, notificacion_id, tema_arn, mensaje_id) VALUES ($1, $2, $3, $4)", [institucionId, notificacion.id, temaArn, confirmacion.mensaje_id]);
      return true;
    });
    if (!enviada) break;
    enviadas++;
  }
  return { enviadas };
}

module.exports = { enviarNotificacionesPendientes };
