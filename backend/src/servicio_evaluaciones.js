const { listarResultadosEvaluacion } = require("./resultados_evaluaciones");
const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarEvaluaciones, crearEvaluacion, editarEvaluacion } = require("./evaluaciones");
const { agregarPregunta, listarPreguntasDocente, editarPregunta, eliminarPregunta } = require("./preguntas");
const { publicarEvaluacion } = require("./publicacion_evaluaciones");
const { iniciarIntento, consultarPreguntasIntento, guardarRespuestaIntento, finalizarIntento, consultarResultadoIntento } = require("./intentos");

function crearServicioEvaluaciones({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool } = {}) {
  let pool;
  return {
    async listarResultados(token, usuarioId, cursoId, evaluacionId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarResultadosEvaluacion(pool, institucionId, usuarioId, cursoId, evaluacionId, despues);
    },
    async listar(token, usuarioId, cursoId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarEvaluaciones(pool, institucionId, usuarioId, cursoId, despues);
    },
    async cerrar() {
      if (pool) await pool.end();
    },
    async editar(token, usuarioId, cursoId, evaluacionId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return editarEvaluacion(pool, institucionId, usuarioId, cursoId, evaluacionId, contenido);
    },
    async crear(token, usuarioId, cursoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return crearEvaluacion(pool, institucionId, usuarioId, cursoId, contenido);
    },
    async listarPreguntas(token, usuarioId, cursoId, evaluacionId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarPreguntasDocente(pool, institucionId, usuarioId, cursoId, evaluacionId, despues);
    },
    async eliminarPregunta(token, usuarioId, cursoId, evaluacionId, preguntaId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return eliminarPregunta(pool, institucionId, usuarioId, cursoId, evaluacionId, preguntaId);
    },
    async editarPregunta(token, usuarioId, cursoId, evaluacionId, preguntaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return editarPregunta(pool, institucionId, usuarioId, cursoId, evaluacionId, preguntaId, contenido);
    },
    async agregarPregunta(token, usuarioId, cursoId, evaluacionId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return agregarPregunta(pool, institucionId, usuarioId, cursoId, evaluacionId, contenido);
    },
    async publicar(token, usuarioId, cursoId, evaluacionId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return publicarEvaluacion(pool, institucionId, usuarioId, cursoId, evaluacionId, contenido);
    },
    async iniciarIntento(token, usuarioId, cursoId, evaluacionId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return iniciarIntento(pool, institucionId, usuarioId, cursoId, evaluacionId);
    },
    async consultarResultadoIntento(token, usuarioId, cursoId, evaluacionId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarResultadoIntento(pool, institucionId, usuarioId, cursoId, evaluacionId);
    },
    async finalizarIntento(token, usuarioId, cursoId, evaluacionId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return finalizarIntento(pool, institucionId, usuarioId, cursoId, evaluacionId, contenido);
    },
    async guardarRespuestaIntento(token, usuarioId, cursoId, evaluacionId, preguntaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return guardarRespuestaIntento(pool, institucionId, usuarioId, cursoId, evaluacionId, preguntaId, contenido);
    },
    async consultarPreguntasIntento(token, usuarioId, cursoId, evaluacionId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return consultarPreguntasIntento(pool, institucionId, usuarioId, cursoId, evaluacionId, despues);
    }
  };
}

module.exports = { crearServicioEvaluaciones };
