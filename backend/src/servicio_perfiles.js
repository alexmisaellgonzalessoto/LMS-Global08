const { crearPool } = require("./base_datos");
const { cambiarRolesAcademicos, cambiarEstadoUsuario } = require("./roles");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { obtenerPerfil, listarUsuarios, consultarUsuario, actualizarNombre } = require("./perfiles");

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
    },
    async listar(token, usuarioId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarUsuarios(pool, institucionId, usuarioId, despues);
    },
    async consultar(token, usuarioId, destinoId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarUsuario(pool, institucionId, usuarioId, destinoId);
    },
    async actualizarNombre(token, usuarioId, nombre) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return actualizarNombre(pool, institucionId, usuarioId, nombre);
    },
    async cambiarRoles(token, usuarioId, destinoId, roles) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return cambiarRolesAcademicos(pool, institucionId, usuarioId, destinoId, roles);
    },
    async cambiarEstado(token, usuarioId, destinoId, activo) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return cambiarEstadoUsuario(pool, institucionId, usuarioId, destinoId, activo);
    }
  };
}

module.exports = { crearServicioPerfiles };
