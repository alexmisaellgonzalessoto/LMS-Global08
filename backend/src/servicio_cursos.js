const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarCursos, crearCurso } = require("./cursos");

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
    },
    async crear(token, usuarioId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return crearCurso(pool, institucionId, usuarioId, contenido);
    }
  };
}

module.exports = { crearServicioCursos };
