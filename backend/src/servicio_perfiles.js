const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { obtenerPerfil } = require("./perfiles");

function crearServicioPerfiles({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async obtener(token, usuarioId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return obtenerPerfil(pool, institucionId, usuarioId);
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

module.exports = { crearServicioPerfiles };
