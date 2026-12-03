const { conInstitucion } = require("./transacciones");

async function guardarEntrega(pool, institucionId, cognitoSub, cursoId, tareaId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof tareaId !== "string" || !uuid.test(tareaId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length !== 1 ||
      !Object.hasOwn(contenido, "contenido") || typeof contenido.contenido !== "string" ||
      !contenido.contenido.trim() || contenido.contenido.length > 20000) {
    throw Object.assign(new Error("Los datos de la entrega no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const rol = usuarioId && await cliente.query("SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2 AND rol = 'estudiantes'", [institucionId, usuarioId]);
    if (!rol?.rows.length) {
      throw Object.assign(new Error("Se requiere un estudiante activo para entregar respuestas."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const tarea = await cliente.query("SELECT id FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, tareaId]);
    if (!tarea.rows.length) return null;
    const resultado = await cliente.query(`
      INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido, entregada_en)
      SELECT $1, $2, $3, $4, clock_timestamp() FROM tareas
      WHERE institucion_id = $1 AND id = $2 AND curso_id = $5 AND publicada AND fecha_limite > clock_timestamp()
      ON CONFLICT (institucion_id, tarea_id, usuario_id) DO UPDATE
        SET contenido = EXCLUDED.contenido, entregada_en = EXCLUDED.entregada_en
      RETURNING id, tarea_id, usuario_id, contenido, entregada_en
    `, [institucionId, tareaId, usuarioId, contenido.contenido.trim(), cursoId]);
    if (!resultado.rows.length) {
      throw Object.assign(new Error("El plazo de entrega ya vencio."), { estado: 409 });
    }
    return resultado.rows[0];
  });
}

async function consultarEntregaPropia(pool, institucionId, cognitoSub, cursoId, tareaId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof tareaId !== "string" || !uuid.test(tareaId)) {
    throw Object.assign(new Error("El curso o la tarea no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id
          AND r.usuario_id = u.id AND r.rol = 'estudiantes')
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) {
      throw Object.assign(new Error("Se requiere un estudiante activo para consultar su entrega."), { estado: 403 });
    }
    const resultado = await cliente.query(`
      SELECT e.id, e.tarea_id, e.usuario_id, e.contenido, e.entregada_en
      FROM entregas e
      JOIN tareas t ON t.institucion_id = e.institucion_id AND t.id = e.tarea_id
      JOIN cursos c ON c.institucion_id = t.institucion_id AND c.id = t.curso_id
      WHERE e.institucion_id = $1 AND e.tarea_id = $2 AND e.usuario_id = $3
        AND c.id = $4 AND c.activo AND t.publicada
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = e.usuario_id AND p.rol = 'estudiantes')
    `, [institucionId, tareaId, usuarioId, cursoId]);
    return resultado.rows[0] || null;
  });
}

async function listarEntregas(pool, institucionId, cognitoSub, cursoId, tareaId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof tareaId !== "string" || !uuid.test(tareaId) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("Los identificadores de la consulta no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id, COALESCE(array_agg(r.rol) FILTER (WHERE r.rol IS NOT NULL), ARRAY[]::varchar[]) AS roles
      FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      LEFT JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
      GROUP BY u.institucion_id, u.id
    `, [cognitoSub, institucionId]);
    const usuario = actor.rows[0];
    const gestiona = usuario?.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!usuario || (!gestiona && !usuario.roles.includes("docentes"))) {
      throw Object.assign(new Error("No tiene permiso para revisar entregas."), { estado: 403 });
    }
    const tarea = await cliente.query(`
      SELECT t.id FROM tareas t JOIN cursos c ON c.institucion_id = t.institucion_id AND c.id = t.curso_id
      WHERE t.institucion_id = $1 AND c.id = $2 AND t.id = $3 AND c.activo
        AND ($4::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id
            AND p.usuario_id = $5 AND p.rol = 'docentes'))
    `, [institucionId, cursoId, tareaId, gestiona, usuario.id]);
    if (!tarea.rows.length) return null;
    if (despues) {
      const cursor = await cliente.query("SELECT id FROM entregas WHERE institucion_id = $1 AND tarea_id = $2 AND id = $3", [institucionId, tareaId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a esta tarea."), { estado: 400 });
    }
    const resultado = await cliente.query(`
      SELECT e.id, e.usuario_id, u.nombre, e.contenido, e.entregada_en
      FROM entregas e JOIN usuarios u ON u.institucion_id = e.institucion_id AND u.id = e.usuario_id
      WHERE e.institucion_id = $1 AND e.tarea_id = $2 AND ($3::uuid IS NULL OR e.id > $3::uuid)
      ORDER BY e.id LIMIT 51
    `, [institucionId, tareaId, despues]);
    const entregas = resultado.rows.slice(0, 50);
    return { entregas, siguiente: resultado.rows.length > 50 ? entregas[49].id : null };
  });
}

module.exports = { guardarEntrega, consultarEntregaPropia, listarEntregas };
