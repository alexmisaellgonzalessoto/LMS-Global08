const { leerJson } = require("./lectura_json");

async function atenderArchivos(solicitud, respuesta, ruta, servicio) {
  const curso = /^\/api\/archivos\/cursos\/([^/]+)$/.exec(ruta);
  const carga = /^\/api\/archivos\/cursos\/([^/]+)\/([^/]+)\/carga$/.exec(ruta);
  const confirmacion = /^\/api\/archivos\/cursos\/([^/]+)\/([^/]+)\/confirmacion$/.exec(ruta);
  const descarga = /^\/api\/archivos\/cursos\/([^/]+)\/([^/]+)\/descarga$/.exec(ruta);
  const adjunto = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/mi-entrega$/.exec(ruta);
  const cargaAdjunto = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/mi-entrega\/([^/]+)\/carga$/.exec(ruta);
  const confirmacionAdjunto = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/mi-entrega\/([^/]+)\/confirmacion$/.exec(ruta);
  const descargaAdjunto = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/mi-entrega\/([^/]+)\/descarga$/.exec(ruta);
  const revisionAdjuntos = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/entregas\/([^/]+)$/.exec(ruta);
  const descargaRevisada = /^\/api\/archivos\/cursos\/([^/]+)\/tareas\/([^/]+)\/entregas\/([^/]+)\/archivos\/([^/]+)\/descarga$/.exec(ruta);
  if (!curso && !carga && !confirmacion && !descarga && !adjunto && !cargaAdjunto && !confirmacionAdjunto && !descargaAdjunto && !revisionAdjuntos && !descargaRevisada) return false;
  const permitidos = descargaRevisada || revisionAdjuntos || descargaAdjunto ? ["GET"] : confirmacionAdjunto ? ["PUT"] : cargaAdjunto ? ["POST"] : adjunto ? ["GET", "POST"] : descarga ? ["GET"] : confirmacion ? ["PUT"] : carga ? ["POST"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (descargaRevisada) {
      const datos = await servicio.descargarAdjuntoRevisado(solicitud.tokenAcceso, solicitud.usuario.id, descargaRevisada[1], descargaRevisada[2], descargaRevisada[3], descargaRevisada[4]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { descarga: datos } : { mensaje: "Adjunto, entrega o curso no encontrado." }));
      return true;
    }
    if (revisionAdjuntos) {
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.revisarAdjuntos(solicitud.tokenAcceso, solicitud.usuario.id, revisionAdjuntos[1], revisionAdjuntos[2], revisionAdjuntos[3], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Entrega, tarea o curso no encontrado." }));
      return true;
    }
    if (descargaAdjunto) {
      const datos = await servicio.descargarAdjunto(solicitud.tokenAcceso, solicitud.usuario.id, descargaAdjunto[1], descargaAdjunto[2], descargaAdjunto[3]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { descarga: datos } : { mensaje: "Adjunto, entrega o curso no encontrado." }));
      return true;
    }
    if (confirmacionAdjunto) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.confirmarAdjunto(solicitud.tokenAcceso, solicitud.usuario.id, confirmacionAdjunto[1], confirmacionAdjunto[2], confirmacionAdjunto[3], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { archivo: datos } : { mensaje: "Adjunto, entrega o curso no encontrado." }));
      return true;
    }
    if (cargaAdjunto) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.prepararCargaAdjunto(solicitud.tokenAcceso, solicitud.usuario.id, cargaAdjunto[1], cargaAdjunto[2], cargaAdjunto[3], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { carga: datos } : { mensaje: "Adjunto, entrega o curso no encontrado." }));
      return true;
    }
    if (adjunto) {
      if (solicitud.method === "GET") {
        const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
        const datos = await servicio.listarAdjuntos(solicitud.tokenAcceso, solicitud.usuario.id, adjunto[1], adjunto[2], cursor);
        respuesta.writeHead(datos ? 200 : 404);
        respuesta.end(JSON.stringify(datos || { mensaje: "Entrega, tarea o curso no encontrado." }));
        return true;
      }
      const contenido = await leerJson(solicitud);
      const datos = await servicio.registrarAdjunto(solicitud.tokenAcceso, solicitud.usuario.id, adjunto[1], adjunto[2], contenido);
      respuesta.writeHead(datos ? 201 : 404);
      respuesta.end(JSON.stringify(datos ? { archivo: datos } : { mensaje: "Entrega, tarea o curso no encontrado." }));
      return true;
    }
    if (descarga) {
      const datos = await servicio.descargar(solicitud.tokenAcceso, solicitud.usuario.id, descarga[1], descarga[2]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { descarga: datos } : { mensaje: "Archivo o curso no encontrado." }));
      return true;
    }
    if (confirmacion) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.confirmar(solicitud.tokenAcceso, solicitud.usuario.id, confirmacion[1], confirmacion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { archivo: datos } : { mensaje: "Archivo o curso no encontrado." }));
      return true;
    }
    if (carga) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.prepararCarga(solicitud.tokenAcceso, solicitud.usuario.id, carga[1], carga[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { carga: datos } : { mensaje: "Archivo o curso no encontrado." }));
      return true;
    }
    if (solicitud.method === "POST") {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.registrar(solicitud.tokenAcceso, solicitud.usuario.id, curso[1], contenido);
      respuesta.writeHead(datos ? 201 : 404);
      respuesta.end(JSON.stringify(datos ? { archivo: datos } : { mensaje: "Curso no encontrado." }));
      return true;
    }
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = await servicio.listar(solicitud.tokenAcceso, solicitud.usuario.id, curso[1], cursor);
    respuesta.writeHead(datos ? 200 : 404);
    respuesta.end(JSON.stringify(datos || { mensaje: "Curso no encontrado." }));
  } catch (error) {
    const estado = [400, 401, 403, 409, 413, 415].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio de archivos no esta disponible."
      : estado === 400 ? "Los datos de la solicitud no son validos."
      : estado === 409 ? (confirmacionAdjunto ? "El plazo vencio o la carga no coincide con los datos registrados." : cargaAdjunto ? "El plazo vencio o el adjunto ya esta disponible." : adjunto ? "El plazo de entrega ya vencio." : confirmacion ? "La carga no existe o no coincide con los datos registrados." : "El archivo ya esta disponible y no admite otra carga.")
      : estado === 413 ? "El contenido supera el limite de 4096 bytes."
      : estado === 415 ? "Se requiere contenido JSON." : "No se pudo autorizar el acceso a los archivos." }));
  }
  return true;
}

module.exports = { atenderArchivos };
