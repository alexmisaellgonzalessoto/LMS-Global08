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

module.exports = { obtenerPerfil };
