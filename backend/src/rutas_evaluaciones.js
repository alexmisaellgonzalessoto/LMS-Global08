const { leerJson } = require("./lectura_json");

async function atenderEvaluaciones(solicitud, respuesta, ruta, servicio) {
  const curso = /^\/api\/evaluaciones\/cursos\/([^/]+)$/.exec(ruta);
  const pregunta = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/preguntas$/.exec(ruta);
  const publicacion = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/publicacion$/.exec(ruta);
  if (!curso && !pregunta && !publicacion) return false;
  const permitidos = publicacion ? ["PUT"] : pregunta ? ["POST"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (publicacion) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.publicar(solicitud.tokenAcceso, solicitud.usuario.id, publicacion[1], publicacion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { evaluacion: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (pregunta) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.agregarPregunta(solicitud.tokenAcceso, solicitud.usuario.id, pregunta[1], pregunta[2], contenido);
      respuesta.writeHead(datos ? 201 : 404);
      respuesta.end(JSON.stringify(datos ? { pregunta: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (solicitud.method === "POST") {
      const contenido = await leerJson(solicitud);
      const evaluacion = await servicio.crear(solicitud.tokenAcceso, solicitud.usuario.id, curso[1], contenido);
      respuesta.writeHead(evaluacion ? 201 : 404);
      respuesta.end(JSON.stringify(evaluacion ? { evaluacion } : { mensaje: "Curso no encontrado." }));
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
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio de evaluaciones no esta disponible."
      : estado === 400 ? "Los datos de la solicitud no son validos."
      : estado === 409 ? (publicacion ? "La evaluacion requiere preguntas completas y una apertura futura." : "La evaluacion no admite cambios o la posicion de la pregunta ya esta ocupada.")
      : estado === 413 ? "El contenido supera el limite de 4096 bytes."
      : estado === 415 ? "Se requiere contenido JSON." : "No se pudo autorizar el acceso a las evaluaciones." }));
  }
  return true;
}

module.exports = { atenderEvaluaciones };
