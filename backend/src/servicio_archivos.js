const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarArchivos, registrarArchivo, obtenerArchivoParaCarga } = require("./archivos");
const { crearCargasS3 } = require("./cargas_s3");

function crearServicioArchivos({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool, cargas = crearCargasS3() } = {}) {
  let pool;
  return {
    async prepararCarga(token, usuarioId, cursoId, archivoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      const archivo = await obtenerArchivoParaCarga(pool, institucionId, usuarioId, cursoId, archivoId, contenido);
      return archivo ? cargas.firmar(archivo) : null;
    },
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
      cargas.cerrar?.();
    }
  };
}

module.exports = { crearServicioArchivos };
