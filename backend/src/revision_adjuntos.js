const { conInstitucion } = require("./transacciones");

async function listarAdjuntosEntrega(pool, institucionId, cognitoSub, cursoId, tareaId, entregaId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, tareaId, entregaId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("Los identificadores de la revision no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para revisar adjuntos."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const tarea = await cliente.query("SELECT id FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR SHARE", [institucionId, cursoId, tareaId]);
    if (!tarea.rows.length) return null;
    const entrega = await cliente.query("SELECT id FROM entregas WHERE institucion_id = $1 AND tarea_id = $2 AND id = $3 FOR SHARE", [institucionId, tareaId, entregaId]);
    if (!entrega.rows.length) return null;
    let creadoEn = null;
    if (despues) {
      const cursor = await cliente.query("SELECT creado_en::text AS fecha FROM archivos_entrega WHERE institucion_id = $1 AND entrega_id = $2 AND id = $3 AND estado = 'disponible'", [institucionId, entregaId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a los adjuntos confirmados de la entrega."), { estado: 400 });
      creadoEn = cursor.rows[0].fecha;
    }
    const consulta = await cliente.query(`
      SELECT id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
      FROM archivos_entrega WHERE institucion_id = $1 AND entrega_id = $2 AND estado = 'disponible'
        AND ($3::timestamptz IS NULL OR (creado_en, id) > ($3::timestamptz, $4::uuid))
      ORDER BY creado_en, id LIMIT 51
    `, [institucionId, entregaId, creadoEn, despues]);
    const archivos = consulta.rows.slice(0, 50);
    return { archivos, siguiente: consulta.rows.length > 50 ? archivos[49].id : null };
  });
}

module.exports = { listarAdjuntosEntrega };
