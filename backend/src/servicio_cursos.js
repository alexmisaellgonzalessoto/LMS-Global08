const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarCursos } = require("./cursos");

function crearServicioCursos({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async listar(token, usuarioId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarCursos(pool, institucionId, usuarioId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

module.exports = { crearServicioCursos };
