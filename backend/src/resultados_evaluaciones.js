const { conInstitucion } = require("./transacciones");

async function listarResultadosEvaluacion(pool, institucionId, cognitoSub, cursoId, evaluacionId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("Los identificadores del listado no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para consultar resultados del curso."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR SHARE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const cierre = await cliente.query("SELECT 1 FROM evaluaciones WHERE institucion_id = $1 AND id = $2 AND cierra_en <= clock_timestamp()", [institucionId, evaluacionId]);
    if (!cierre.rows.length) throw Object.assign(new Error("Los resultados requieren una evaluacion cerrada."), { estado: 409 });
    if (despues) {
      const cursor = await cliente.query("SELECT id FROM intentos_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND id = $3 AND finalizado_en IS NOT NULL", [institucionId, evaluacionId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a los resultados de esta evaluacion."), { estado: 400 });
    }
    const consulta = await cliente.query(`
      SELECT t.id, t.usuario_id, u.nombre, t.iniciado_en, t.finalizado_en, t.porcentaje
      FROM intentos_evaluacion t JOIN usuarios u ON u.institucion_id = t.institucion_id AND u.id = t.usuario_id
      WHERE t.institucion_id = $1 AND t.evaluacion_id = $2 AND t.finalizado_en IS NOT NULL
        AND ($3::uuid IS NULL OR t.id > $3::uuid) ORDER BY t.id LIMIT 51
    `, [institucionId, evaluacionId, despues]);
    const resultados = consulta.rows.slice(0, 50).map(fila => ({ ...fila, porcentaje: Number(fila.porcentaje) }));
    return { resultados, siguiente: consulta.rows.length > 50 ? resultados[49].id : null };
  });
}

module.exports = { listarResultadosEvaluacion };
