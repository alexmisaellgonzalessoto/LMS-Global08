const { conInstitucion } = require("./transacciones");

async function cambiarRolesAcademicos(pool, institucionId, cognitoSub, usuarioId, roles) {
  if (typeof usuarioId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(usuarioId) ||
      !Array.isArray(roles) || roles.length > 2 || roles.some(rol => !["docentes", "estudiantes"].includes(rol)) || new Set(roles).size !== roles.length) {
    throw Object.assign(new Error("Los roles academicos o el usuario no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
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
      throw Object.assign(new Error("No tiene permiso para cambiar estos roles."), { estado: 403 });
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
    await cliente.query("DELETE FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId]);
    await cliente.query("INSERT INTO usuarios_roles (institucion_id, usuario_id, rol) SELECT $1, $2, unnest($3::varchar[])", [institucionId, usuarioId, roles]);
    return { id: destino.rows[0].id, roles: [...roles].sort() };
  });
}

module.exports = { cambiarRolesAcademicos };
