const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarArchivos, registrarArchivo } = require("./archivos");

function crearServicioArchivos({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async registrar(token, usuarioId, cursoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return registrarArchivo(pool, institucionId, usuarioId, cursoId, contenido);
    },
    async listar(token, usuarioId, cursoId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarArchivos(pool, institucionId, usuarioId, cursoId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

module.exports = { crearServicioArchivos };
