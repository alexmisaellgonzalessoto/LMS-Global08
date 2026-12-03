const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarTareas, crearTarea, publicarTarea } = require("./tareas");

function crearServicioTareas({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async listar(token, usuarioId, cursoId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarTareas(pool, institucionId, usuarioId, cursoId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    },
    async crear(token, usuarioId, cursoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return crearTarea(pool, institucionId, usuarioId, cursoId, contenido);
    },
    async publicar(token, usuarioId, cursoId, tareaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return publicarTarea(pool, institucionId, usuarioId, cursoId, tareaId, contenido);
    }
  };
}

module.exports = { crearServicioTareas };
