const { leerJson } = require("./lectura_json");

async function atenderEvaluaciones(solicitud, respuesta, ruta, servicio) {
  const curso = /^\/api\/evaluaciones\/cursos\/([^/]+)$/.exec(ruta);
  const pregunta = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/preguntas$/.exec(ruta);
  const publicacion = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/publicacion$/.exec(ruta);
  const intento = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/mi-intento$/.exec(ruta);
  const cuestionario = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/mi-intento\/preguntas$/.exec(ruta);
  const respuestaIntento = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/mi-intento\/respuestas\/([^/]+)$/.exec(ruta);
  const finalizacion = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/mi-intento\/finalizacion$/.exec(ruta);
  const resultado = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/mi-intento\/resultado$/.exec(ruta);
  const resultadosCurso = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/resultados$/.exec(ruta);
  const edicionPregunta = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)\/preguntas\/([^/]+)$/.exec(ruta);
  const edicionEvaluacion = /^\/api\/evaluaciones\/cursos\/([^/]+)\/([^/]+)$/.exec(ruta);
  if (!curso && !pregunta && !publicacion && !intento && !cuestionario && !respuestaIntento && !finalizacion && !resultado && !resultadosCurso && !edicionPregunta && !edicionEvaluacion) return false;
  const permitidos = edicionEvaluacion ? ["PUT"] : edicionPregunta ? ["PUT", "DELETE"] : resultadosCurso ? ["GET"] : resultado ? ["GET"] : finalizacion ? ["PUT"] : respuestaIntento ? ["PUT"] : cuestionario ? ["GET"] : intento ? ["POST"] : publicacion ? ["PUT"] : pregunta ? ["GET", "POST"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (edicionEvaluacion) {
      const contenido = await leerJson(solicitud, { limite: 32768 });
      const datos = await servicio.editar(solicitud.tokenAcceso, solicitud.usuario.id, edicionEvaluacion[1], edicionEvaluacion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { evaluacion: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (edicionPregunta && solicitud.method === "DELETE") {
      solicitud.resume();
      const datos = await servicio.eliminarPregunta(solicitud.tokenAcceso, solicitud.usuario.id, edicionPregunta[1], edicionPregunta[2], edicionPregunta[3]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { pregunta: datos } : { mensaje: "Pregunta, evaluacion o curso no encontrado." }));
      return true;
    }
    if (edicionPregunta) {
      const contenido = await leerJson(solicitud, { limite: 131072 });
      const datos = await servicio.editarPregunta(solicitud.tokenAcceso, solicitud.usuario.id, edicionPregunta[1], edicionPregunta[2], edicionPregunta[3], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { pregunta: datos } : { mensaje: "Pregunta, evaluacion o curso no encontrado." }));
      return true;
    }
    if (resultadosCurso) {
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.listarResultados(solicitud.tokenAcceso, solicitud.usuario.id, resultadosCurso[1], resultadosCurso[2], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (resultado) {
      const datos = await servicio.consultarResultadoIntento(solicitud.tokenAcceso, solicitud.usuario.id, resultado[1], resultado[2]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { resultado: datos } : { mensaje: "Intento o evaluacion no encontrado." }));
      return true;
    }
    if (finalizacion) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.finalizarIntento(solicitud.tokenAcceso, solicitud.usuario.id, finalizacion[1], finalizacion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { intento: datos } : { mensaje: "Intento o evaluacion no encontrado." }));
      return true;
    }
    if (respuestaIntento) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.guardarRespuestaIntento(solicitud.tokenAcceso, solicitud.usuario.id, respuestaIntento[1], respuestaIntento[2], respuestaIntento[3], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { respuesta: datos } : { mensaje: "Intento, pregunta u opcion no encontrado." }));
      return true;
    }
    if (cuestionario) {
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.consultarPreguntasIntento(solicitud.tokenAcceso, solicitud.usuario.id, cuestionario[1], cuestionario[2], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Intento o evaluacion no encontrado." }));
      return true;
    }
    if (intento) {
      solicitud.resume();
      const datos = await servicio.iniciarIntento(solicitud.tokenAcceso, solicitud.usuario.id, intento[1], intento[2]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { intento: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (publicacion) {
      const contenido = await leerJson(solicitud);
      const datos = await servicio.publicar(solicitud.tokenAcceso, solicitud.usuario.id, publicacion[1], publicacion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { evaluacion: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (pregunta && solicitud.method === "GET") {
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.listarPreguntas(solicitud.tokenAcceso, solicitud.usuario.id, pregunta[1], pregunta[2], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (pregunta) {
      const contenido = await leerJson(solicitud, { limite: 131072 });
      const datos = await servicio.agregarPregunta(solicitud.tokenAcceso, solicitud.usuario.id, pregunta[1], pregunta[2], contenido);
      respuesta.writeHead(datos ? 201 : 404);
      respuesta.end(JSON.stringify(datos ? { pregunta: datos } : { mensaje: "Evaluacion o curso no encontrado." }));
      return true;
    }
    if (solicitud.method === "POST") {
      const contenido = await leerJson(solicitud, { limite: 32768 });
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
      : estado === 409 ? (edicionEvaluacion ? "Solo se editan borradores antes de su apertura." : resultadosCurso ? "Los resultados requieren una evaluacion cerrada." : resultado ? "El resultado requiere un intento finalizado y una evaluacion cerrada." : finalizacion ? "El intento no puede finalizarse antes de la apertura o sin preguntas." : cuestionario || respuestaIntento ? "El intento esta finalizado o fuera del horario permitido." : intento ? "La evaluacion no esta dentro de su horario de disponibilidad." : publicacion ? "La evaluacion requiere preguntas completas y una apertura futura." : "La evaluacion no admite cambios o la posicion de la pregunta ya esta ocupada.")
      : estado === 413 ? "El contenido supera el limite permitido."
      : estado === 415 ? "Se requiere contenido JSON." : "No se pudo autorizar el acceso a las evaluaciones." }));
  }
  return true;
}

module.exports = { atenderEvaluaciones };
