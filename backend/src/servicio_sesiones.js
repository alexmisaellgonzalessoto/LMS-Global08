const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { consultarSesion, programarSesion, iniciarSesion, finalizarSesion, reproducirSesion } = require("./sesiones_en_vivo");
const { crearReproductorKinesis } = require("./reproduccion_kinesis");

function crearServicioSesiones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool, reproductor = crearReproductorKinesis() } = {}) {
  let pool;
  return {
    async reproducir(token, usuarioId, cursoId, claseId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return reproducirSesion(pool, institucionId, usuarioId, cursoId, claseId, reproductor);
    },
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
      try {
        if (pool) await pool.end();
      } finally {
        reproductor.cerrar();
      }
    }
  };
}

module.exports = { crearServicioSesiones };
