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

async function crearCurso(pool, institucionId, cognitoSub, contenido) {
  if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["codigo", "nombre", "descripcion"].includes(campo)) ||
      typeof contenido.codigo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(contenido.codigo.trim()) ||
      typeof contenido.nombre !== "string" || !contenido.nombre.trim() || contenido.nombre.trim().length > 200 ||
      (Object.hasOwn(contenido, "descripcion") && (typeof contenido.descripcion !== "string" || contenido.descripcion.length > 4000))) {
    throw Object.assign(new Error("Los datos del curso no son validos."), { estado: 400 });
  }
  try {
    return await conInstitucion(pool, institucionId, async cliente => {
      const actor = await cliente.query(`
        SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
        WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        FOR UPDATE OF u
      `, [cognitoSub, institucionId]);
      const actorId = actor.rows[0]?.id;
      const permiso = actorId && await cliente.query(`
        SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2
          AND rol IN ('administradores', 'responsables_institucion') LIMIT 1
      `, [institucionId, actorId]);
      if (!permiso?.rows.length) {
        throw Object.assign(new Error("No tiene permiso para crear cursos."), { estado: 403 });
      }
      const resultado = await cliente.query(`
        INSERT INTO cursos (institucion_id, codigo, nombre, descripcion) VALUES ($1, $2, $3, $4)
        RETURNING id, codigo, nombre, descripcion, activo
      `, [institucionId, contenido.codigo.trim().toUpperCase(), contenido.nombre.trim(), contenido.descripcion?.trim() || ""]);
      return resultado.rows[0];
    });
  } catch (error) {
    if (error.code === "23505") {
      throw Object.assign(new Error("Ya existe un curso con ese codigo en la institucion."), { estado: 409 });
    }
    throw error;
  }
}

module.exports = { listarCursos, crearCurso };
