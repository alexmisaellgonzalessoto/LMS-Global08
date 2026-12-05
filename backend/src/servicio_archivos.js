const { crearPool } = require("./base_datos");
const { crearResolverInstitucion } = require("./institucion_cognito");
const { listarArchivos, registrarArchivo, obtenerArchivoParaCarga, confirmarArchivo, obtenerArchivoParaDescarga } = require("./archivos");
const { crearCargasS3 } = require("./cargas_s3");
const { listarAdjuntosEntrega, obtenerAdjuntoParaRevision } = require("./revision_adjuntos");
const { registrarAdjuntoPropio, obtenerAdjuntoParaCarga, confirmarAdjuntoPropio, listarAdjuntosPropios, obtenerAdjuntoPropioParaDescarga } = require("./archivos_entregas");

function crearServicioArchivos({ resolverInstitucion = crearResolverInstitucion(), abrirPool = crearPool, cargas = crearCargasS3() } = {}) {
  let pool;
  return {
    async descargarAdjuntoRevisado(token, usuarioId, cursoId, tareaId, entregaId, archivoId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      const archivo = await obtenerAdjuntoParaRevision(pool, institucionId, usuarioId, cursoId, tareaId, entregaId, archivoId);
      return archivo ? cargas.descargar(archivo) : null;
    },
    async revisarAdjuntos(token, usuarioId, cursoId, tareaId, entregaId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarAdjuntosEntrega(pool, institucionId, usuarioId, cursoId, tareaId, entregaId, despues);
    },
    async descargarAdjunto(token, usuarioId, cursoId, tareaId, archivoId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      const archivo = await obtenerAdjuntoPropioParaDescarga(pool, institucionId, usuarioId, cursoId, tareaId, archivoId);
      return archivo ? cargas.descargar(archivo) : null;
    },
    async listarAdjuntos(token, usuarioId, cursoId, tareaId, despues) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return listarAdjuntosPropios(pool, institucionId, usuarioId, cursoId, tareaId, despues);
    },
    async confirmarAdjunto(token, usuarioId, cursoId, tareaId, archivoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return confirmarAdjuntoPropio(pool, institucionId, usuarioId, cursoId, tareaId, archivoId, contenido, archivo => cargas.comprobar(archivo));
    },
    async prepararCargaAdjunto(token, usuarioId, cursoId, tareaId, archivoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      const archivo = await obtenerAdjuntoParaCarga(pool, institucionId, usuarioId, cursoId, tareaId, archivoId, contenido);
      return archivo ? cargas.firmar(archivo) : null;
    },
    async registrarAdjunto(token, usuarioId, cursoId, tareaId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return registrarAdjuntoPropio(pool, institucionId, usuarioId, cursoId, tareaId, contenido);
    },
    async descargar(token, usuarioId, cursoId, archivoId) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      const archivo = await obtenerArchivoParaDescarga(pool, institucionId, usuarioId, cursoId, archivoId);
      return archivo ? cargas.descargar(archivo) : null;
    },
    async confirmar(token, usuarioId, cursoId, archivoId, contenido) {
      const institucionId = await resolverInstitucion(token, usuarioId);
      pool ||= abrirPool();
      return confirmarArchivo(pool, institucionId, usuarioId, cursoId, archivoId, contenido, archivo => cargas.comprobar(archivo));
    },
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
