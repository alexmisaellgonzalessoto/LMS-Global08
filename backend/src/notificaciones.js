const { conInstitucion } = require("./transacciones");

async function conUsuarioNotificaciones(pool, institucionId, cognitoSub, operacion) {
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id AND r.usuario_id = u.id)
      FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) throw Object.assign(new Error("No tiene acceso a las notificaciones."), { estado: 403 });
    return operacion(cliente, usuarioId);
  });
}

async function listarNotificaciones(pool, institucionId, cognitoSub, despues = null) {
  if (despues !== null && (typeof despues !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(despues))) {
    throw Object.assign(new Error("El cursor de notificaciones no es valido."), { estado: 400 });
  }
  return conUsuarioNotificaciones(pool, institucionId, cognitoSub, async (cliente, usuarioId) => {
    let creadaEn = null;
    if (despues) {
      const cursor = await cliente.query("SELECT creada_en::text AS fecha FROM notificaciones WHERE institucion_id = $1 AND destinatario_id = $2 AND id = $3", [institucionId, usuarioId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a sus notificaciones."), { estado: 400 });
      creadaEn = cursor.rows[0].fecha;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, mensaje, creada_en, leida_en FROM notificaciones
      WHERE institucion_id = $1 AND destinatario_id = $2
        AND ($3::timestamptz IS NULL OR (creada_en, id) < ($3::timestamptz, $4::uuid))
      ORDER BY creada_en DESC, id DESC LIMIT 51
    `, [institucionId, usuarioId, creadaEn, despues]);
    const notificaciones = resultado.rows.slice(0, 50);
    return { notificaciones, siguiente: resultado.rows.length > 50 ? notificaciones[49].id : null };
  });
}

async function marcarNotificacionLeida(pool, institucionId, cognitoSub, notificacionId, contenido) {
  if (typeof notificacionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificacionId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length) {
    throw Object.assign(new Error("Indique una notificacion valida y un objeto JSON vacio."), { estado: 400 });
  }
  return conUsuarioNotificaciones(pool, institucionId, cognitoSub, async (cliente, usuarioId) => {
    const resultado = await cliente.query(`
      UPDATE notificaciones SET leida_en = COALESCE(leida_en, clock_timestamp())
      WHERE institucion_id = $1 AND destinatario_id = $2 AND id = $3
      RETURNING id, titulo, mensaje, creada_en, leida_en
    `, [institucionId, usuarioId, notificacionId]);
    return resultado.rows[0] || null;
  });
}

module.exports = { listarNotificaciones, marcarNotificacionLeida };
