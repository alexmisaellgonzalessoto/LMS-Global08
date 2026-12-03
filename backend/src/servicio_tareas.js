const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarTareas, crearTarea, publicarTarea, editarTarea } = require("./tareas");
const { guardarEntrega, consultarEntregaPropia, listarEntregas } = require("./entregas");
const { calificarEntrega, consultarCalificacionPropia } = require("./calificaciones");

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
    async editar(token, usuarioId, cursoId, tareaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return editarTarea(pool, institucionId, usuarioId, cursoId, tareaId, contenido);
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
    },
    async entregar(token, usuarioId, cursoId, tareaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return guardarEntrega(pool, institucionId, usuarioId, cursoId, tareaId, contenido);
    },
    async consultarEntrega(token, usuarioId, cursoId, tareaId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarEntregaPropia(pool, institucionId, usuarioId, cursoId, tareaId);
    },
    async listarEntregas(token, usuarioId, cursoId, tareaId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarEntregas(pool, institucionId, usuarioId, cursoId, tareaId, despues);
    },
    async calificar(token, usuarioId, cursoId, tareaId, entregaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return calificarEntrega(pool, institucionId, usuarioId, cursoId, tareaId, entregaId, contenido);
    },
    async consultarCalificacion(token, usuarioId, cursoId, tareaId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarCalificacionPropia(pool, institucionId, usuarioId, cursoId, tareaId);
    }
  };
}

module.exports = { crearServicioTareas };
