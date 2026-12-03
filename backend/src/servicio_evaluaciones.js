const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarEvaluaciones, crearEvaluacion } = require("./evaluaciones");

function crearServicioEvaluaciones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async listar(token, usuarioId, cursoId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarEvaluaciones(pool, institucionId, usuarioId, cursoId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    },
    async crear(token, usuarioId, cursoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return crearEvaluacion(pool, institucionId, usuarioId, cursoId, contenido);
    }
  };
}

module.exports = { crearServicioEvaluaciones };
