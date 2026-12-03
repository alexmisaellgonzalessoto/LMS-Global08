const { conInstitucion } = require("./transacciones");

async function calificarEntrega(pool, institucionId, cognitoSub, cursoId, tareaId, entregaId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, tareaId, entregaId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["porcentaje", "retroalimentacion"].includes(campo)) ||
      typeof contenido.porcentaje !== "number" || !Number.isFinite(contenido.porcentaje) ||
      contenido.porcentaje < 0 || contenido.porcentaje > 100 || Number(contenido.porcentaje.toFixed(2)) !== contenido.porcentaje ||
      (Object.hasOwn(contenido, "retroalimentacion") && (typeof contenido.retroalimentacion !== "string" || contenido.retroalimentacion.length > 4000))) {
    throw Object.assign(new Error("Los datos de la calificacion no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) {
      throw Object.assign(new Error("No tiene permiso para calificar entregas."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes'))
      FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const tarea = await cliente.query("SELECT id FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, tareaId]);
    if (!tarea.rows.length) return null;
    const entrega = await cliente.query("SELECT usuario_id FROM entregas WHERE institucion_id = $1 AND tarea_id = $2 AND id = $3 FOR UPDATE", [institucionId, tareaId, entregaId]);
    if (!entrega.rows.length) return null;
    if (entrega.rows[0].usuario_id === usuarioId) {
      throw Object.assign(new Error("No puede calificar su propia entrega."), { estado: 403 });
    }
    const resultado = await cliente.query(`
      INSERT INTO calificaciones_entregas (institucion_id, entrega_id, calificador_id, porcentaje, retroalimentacion, calificada_en)
      SELECT $1, $2, $3, $4, $5, clock_timestamp() FROM tareas
      WHERE institucion_id = $1 AND id = $6 AND curso_id = $7 AND publicada AND fecha_limite <= clock_timestamp()
      ON CONFLICT (institucion_id, entrega_id) DO UPDATE SET
        calificador_id = EXCLUDED.calificador_id, porcentaje = EXCLUDED.porcentaje,
        retroalimentacion = EXCLUDED.retroalimentacion, calificada_en = EXCLUDED.calificada_en
      RETURNING entrega_id, calificador_id, porcentaje, retroalimentacion, calificada_en
    `, [institucionId, entregaId, usuarioId, contenido.porcentaje, contenido.retroalimentacion?.trim() || "", tareaId, cursoId]);
    if (!resultado.rows.length) {
      throw Object.assign(new Error("La tarea todavia admite entregas."), { estado: 409 });
    }
    return { ...resultado.rows[0], porcentaje: Number(resultado.rows[0].porcentaje) };
  });
}

async function consultarCalificacionPropia(pool, institucionId, cognitoSub, cursoId, tareaId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, tareaId].some(id => typeof id !== "string" || !uuid.test(id))) {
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
      throw Object.assign(new Error("Se requiere un estudiante activo para consultar su calificacion."), { estado: 403 });
    }
    const resultado = await cliente.query(`
      SELECT n.entrega_id, n.porcentaje, n.retroalimentacion, n.calificada_en
      FROM calificaciones_entregas n
      JOIN entregas e ON e.institucion_id = n.institucion_id AND e.id = n.entrega_id
      JOIN tareas t ON t.institucion_id = e.institucion_id AND t.id = e.tarea_id
      JOIN cursos c ON c.institucion_id = t.institucion_id AND c.id = t.curso_id
      WHERE n.institucion_id = $1 AND e.usuario_id = $2 AND t.id = $3 AND c.id = $4 AND c.activo AND t.publicada
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = e.usuario_id AND p.rol = 'estudiantes')
    `, [institucionId, usuarioId, tareaId, cursoId]);
    if (!resultado.rows.length) return null;
    return { ...resultado.rows[0], porcentaje: Number(resultado.rows[0].porcentaje) };
  });
}

module.exports = { calificarEntrega, consultarCalificacionPropia };
