const { conInstitucion } = require("./transacciones");

async function listarEvaluaciones(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("El curso o cursor no es valido."), { estado: 400 });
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
    if (!usuario || !usuario.roles.length) {
      throw Object.assign(new Error("No tiene acceso a las evaluaciones."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
        AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id
            AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])))
    `, [institucionId, cursoId, gestiona, usuario.id, usuario.roles]);
    if (!curso.rows.length) return null;
    const verBorradores = gestiona || curso.rows[0].docente;
    let apertura = null;
    if (despues) {
      const cursor = await cliente.query("SELECT abre_en::text AS apertura FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND ($4::boolean OR publicada)", [institucionId, cursoId, despues, verBorradores]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al listado autorizado."), { estado: 400 });
      apertura = cursor.rows[0].apertura;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, descripcion, abre_en, cierra_en, publicada FROM evaluaciones
      WHERE institucion_id = $1 AND curso_id = $2 AND ($3::boolean OR publicada)
        AND ($4::timestamptz IS NULL OR (abre_en, id) > ($4::timestamptz, $5::uuid))
      ORDER BY abre_en, id LIMIT 51
    `, [institucionId, cursoId, verBorradores, apertura, despues]);
    const evaluaciones = resultado.rows.slice(0, 50);
    return { evaluaciones, siguiente: resultado.rows.length > 50 ? evaluaciones[49].id : null };
  });
}

module.exports = { listarEvaluaciones };
