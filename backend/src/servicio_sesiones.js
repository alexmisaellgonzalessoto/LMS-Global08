const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { consultarSesion, programarSesion, iniciarSesion, finalizarSesion } = require("./sesiones_en_vivo");

function crearServicioSesiones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async finalizar(token, usuarioId, cursoId, claseId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return finalizarSesion(pool, institucionId, usuarioId, cursoId, claseId, contenido);
    },
    async iniciar(token, usuarioId, cursoId, claseId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return iniciarSesion(pool, institucionId, usuarioId, cursoId, claseId, contenido);
    },
    async programar(token, usuarioId, cursoId, claseId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return programarSesion(pool, institucionId, usuarioId, cursoId, claseId, contenido);
    },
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
