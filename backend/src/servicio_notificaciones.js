const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarNotificaciones, marcarNotificacionLeida } = require("./notificaciones");

function crearServicioNotificaciones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async marcarLeida(token, usuarioId, notificacionId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return marcarNotificacionLeida(pool, institucionId, usuarioId, notificacionId, contenido);
    },
    async listar(token, usuarioId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarNotificaciones(pool, institucionId, usuarioId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    }
  };
}

module.exports = { crearServicioNotificaciones };
