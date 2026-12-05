const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { consultarSesion } = require("./sesiones_en_vivo");

function crearServicioSesiones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async consultar(token, usuarioId, cursoId, claseId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarSesion(pool, institucionId, usuarioId, cursoId, claseId);
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

module.exports = { crearServicioSesiones };
