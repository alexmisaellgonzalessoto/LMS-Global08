const { conInstitucion } = require("./transacciones");

async function cambiarRolesAcademicos(pool, institucionId, cognitoSub, usuarioId, roles) {
  if (typeof usuarioId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usuarioId) ||
      !Array.isArray(roles) || roles.length > 2 || roles.some(rol => !["docentes", "estudiantes"].includes(rol)) || new Set(roles).size !== roles.length) {
    throw Object.assign(new Error("Los roles academicos o el usuario no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const destino = await autorizarGestionUsuario(cliente, institucionId, cognitoSub, usuarioId);
    if (!destino) return null;
    await cliente.query("DELETE FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId]);
    await cliente.query("INSERT INTO usuarios_roles (institucion_id, usuario_id, rol) SELECT $1, $2, unnest($3::varchar[])", [institucionId, usuarioId, roles]);
    return { id: destino.id, roles: [...roles].sort() };
  });
}

async function autorizarGestionUsuario(cliente, institucionId, cognitoSub, usuarioId) {
    if (typeof usuarioId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usuarioId)) {
      throw Object.assign(new Error("El identificador del usuario no es valido."), { estado: 400 });
    }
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
    if (!permiso?.rows.length || actorId === usuarioId.toLowerCase()) {
      throw Object.assign(new Error("No tiene permiso para modificar esta cuenta."), { estado: 403 });
    }
    const destino = await cliente.query("SELECT id FROM usuarios WHERE institucion_id = $1 AND id = $2 FOR UPDATE", [institucionId, usuarioId]);
    if (!destino.rows.length) return null;
    const protegido = await cliente.query(`
      SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2
        AND rol IN ('administradores', 'responsables_institucion') LIMIT 1
    `, [institucionId, usuarioId]);
    if (protegido.rows.length) {
      throw Object.assign(new Error("No se pueden modificar cuentas de administracion por esta ruta."), { estado: 403 });
    }
    return destino.rows[0];
}

async function cambiarEstadoUsuario(pool, institucionId, cognitoSub, usuarioId, activo) {
  if (typeof activo !== "boolean") {
    throw Object.assign(new Error("El estado debe ser verdadero o falso."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const destino = await autorizarGestionUsuario(cliente, institucionId, cognitoSub, usuarioId);
    if (!destino) return null;
    const resultado = await cliente.query("UPDATE usuarios SET activo = $1 WHERE institucion_id = $2 AND id = $3 RETURNING id, activo", [activo, institucionId, usuarioId]);
    return resultado.rows[0];
  });
}

module.exports = { cambiarRolesAcademicos, cambiarEstadoUsuario };
