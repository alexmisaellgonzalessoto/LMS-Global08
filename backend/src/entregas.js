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

module.exports = { guardarEntrega, consultarEntregaPropia };
