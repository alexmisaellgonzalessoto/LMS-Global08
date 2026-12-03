const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarCursos, crearCurso } = require("./cursos");
const { inscribirParticipante, retirarParticipante } = require("./inscripciones");
const { listarClases, crearClase, actualizarClase } = require("./clases");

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
    },
    async inscribir(token, usuarioId, cursoId, participanteId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return inscribirParticipante(pool, institucionId, usuarioId, cursoId, participanteId, contenido);
    },
    async retirar(token, usuarioId, cursoId, participanteId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return retirarParticipante(pool, institucionId, usuarioId, cursoId, participanteId);
    },
    async listarClases(token, usuarioId, cursoId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarClases(pool, institucionId, usuarioId, cursoId, despues);
    },
    async crearClase(token, usuarioId, cursoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return crearClase(pool, institucionId, usuarioId, cursoId, contenido);
    },
    async actualizarClase(token, usuarioId, cursoId, claseId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return actualizarClase(pool, institucionId, usuarioId, cursoId, claseId, contenido);
    }
  };
}

module.exports = { crearServicioCursos };
