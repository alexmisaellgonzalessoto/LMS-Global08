const { conInstitucion } = require("./transacciones");

async function listarClases(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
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
      throw Object.assign(new Error("No tiene acceso a las clases."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])
        ))
    `, [institucionId, cursoId, gestiona, usuario.id, usuario.roles]);
    if (!curso.rows.length) return null;
    let inicio = null;
    if (despues) {
      const cursor = await cliente.query("SELECT inicio::text AS inicio FROM clases WHERE institucion_id = $1 AND curso_id = $2 AND id = $3", [institucionId, cursoId, despues]);
      if (!cursor.rows.length) {
        throw Object.assign(new Error("El cursor no pertenece a este curso."), { estado: 400 });
      }
      inicio = cursor.rows[0].inicio;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, descripcion, inicio, fin FROM clases
      WHERE institucion_id = $1 AND curso_id = $2
        AND ($3::timestamptz IS NULL OR (inicio, id) > ($3::timestamptz, $4::uuid))
      ORDER BY inicio, id LIMIT 51
    `, [institucionId, cursoId, inicio, despues]);
    const clases = resultado.rows.slice(0, 50);
    return { clases, siguiente: resultado.rows.length > 50 ? clases[49].id : null };
  });
}

module.exports = { listarClases };
