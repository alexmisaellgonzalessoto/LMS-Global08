const { conInstitucion } = require("./transacciones");

async function listarCursos(pool, institucionId, cognitoSub, despues = null) {
  if (despues !== null && (typeof despues !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(despues))) {
    throw Object.assign(new Error("El cursor no es valido."), { estado: 400 });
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
      throw Object.assign(new Error("No tiene acceso a los cursos."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const resultado = await cliente.query(`
      SELECT c.id, c.codigo, c.nombre, c.descripcion FROM cursos c
      WHERE c.institucion_id = $1 AND c.activo AND ($2::uuid IS NULL OR c.id > $2::uuid)
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id
            AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])
        ))
      ORDER BY c.id LIMIT 51
    `, [institucionId, despues, gestiona, usuario.id, usuario.roles]);
    const cursos = resultado.rows.slice(0, 50);
    return { cursos, siguiente: resultado.rows.length > 50 ? cursos[49].id : null };
  });
}

module.exports = { listarCursos };
