const { conInstitucion } = require("./transacciones");

async function obtenerPerfil(pool, institucionId, cognitoSub) {
  if (typeof cognitoSub !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cognitoSub)) {
    throw new Error("El usuario debe tener un identificador UUID valido");
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const resultado = await cliente.query(`
      SELECT u.id, u.institucion_id, u.correo, u.nombre,
        COALESCE(array_agg(r.rol ORDER BY r.rol)
          FILTER (WHERE r.rol IS NOT NULL), ARRAY[]::varchar[]) AS roles
      FROM usuarios u
      JOIN instituciones i ON i.id = u.institucion_id
      LEFT JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
      GROUP BY u.institucion_id, u.id
    `, [cognitoSub, institucionId]);
    return resultado.rows[0] || null;
  });
}

async function listarUsuarios(pool, institucionId, cognitoSub, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cognitoSub !== "string" || !uuid.test(cognitoSub)) {
    throw new Error("El usuario debe tener un identificador UUID valido");
  }
  if (despues !== null && (typeof despues !== "string" || !uuid.test(despues))) {
    throw Object.assign(new Error("El cursor de paginacion no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const permiso = await cliente.query(`
      SELECT 1 FROM usuarios u
      JOIN instituciones i ON i.id = u.institucion_id
      JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND r.rol IN ('administradores', 'responsables_institucion')
      LIMIT 1
    `, [cognitoSub, institucionId]);
    if (!permiso.rows.length) return null;
    const resultado = await cliente.query(`
      SELECT id, correo, nombre, activo FROM usuarios
      WHERE institucion_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid)
      ORDER BY id LIMIT 51
    `, [institucionId, despues]);
    const usuarios = resultado.rows.slice(0, 50);
    return { usuarios, siguiente: resultado.rows.length > 50 ? usuarios[49].id : null };
  });
}

async function consultarUsuario(pool, institucionId, cognitoSub, usuarioId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof usuarioId !== "string" || !uuid.test(usuarioId)) {
    throw Object.assign(new Error("El identificador del usuario no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const permiso = await cliente.query(`
      SELECT 1 FROM usuarios u
      JOIN instituciones i ON i.id = u.institucion_id
      JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND r.rol IN ('administradores', 'responsables_institucion') LIMIT 1
    `, [cognitoSub, institucionId]);
    if (!permiso.rows.length) {
      throw Object.assign(new Error("No tiene permiso para consultar usuarios."), { estado: 403 });
    }
    const resultado = await cliente.query(`
      SELECT u.id, u.correo, u.nombre, u.activo,
        COALESCE(array_agg(r.rol ORDER BY r.rol)
          FILTER (WHERE r.rol IS NOT NULL), ARRAY[]::varchar[]) AS roles
      FROM usuarios u
      LEFT JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.institucion_id = $1 AND u.id = $2
      GROUP BY u.institucion_id, u.id
    `, [institucionId, usuarioId]);
    return resultado.rows[0] || null;
  });
}

async function actualizarNombre(pool, institucionId, cognitoSub, nombre) {
  if (typeof nombre !== "string" || !nombre.trim() || nombre.trim().length > 200) {
    throw Object.assign(new Error("El nombre debe tener entre 1 y 200 caracteres."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const resultado = await cliente.query(`
      UPDATE usuarios u SET nombre = $1
      FROM instituciones i
      WHERE u.institucion_id = i.id AND u.institucion_id = $2
        AND u.cognito_sub = $3 AND u.activo AND i.activa
      RETURNING u.id, u.nombre
    `, [nombre.trim(), institucionId, cognitoSub]);
    return resultado.rows[0] || null;
  });
}

module.exports = { obtenerPerfil, listarUsuarios, consultarUsuario, actualizarNombre };
