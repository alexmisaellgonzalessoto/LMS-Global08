const { leerJson } = require("./lectura_json");

async function atenderAcademico(solicitud, respuesta, ruta, servicio) {
  const inscripcion = /^\/api\/academico\/cursos\/([^/]+)\/participantes\/([^/]+)$/.exec(ruta);
  const clases = /^\/api\/academico\/cursos\/([^/]+)\/clases$/.exec(ruta);
  const editarClase = /^\/api\/academico\/cursos\/([^/]+)\/clases\/([^/]+)$/.exec(ruta);
  if (!inscripcion && !clases && !editarClase && ruta !== "/api/academico/cursos") return false;
  const permitidos = inscripcion ? ["PUT", "DELETE"] : editarClase ? ["PUT"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (editarClase) {
      const contenido = await leerJson(solicitud, { limite: 32768 });
      const clase = await servicio.actualizarClase(solicitud.tokenAcceso, solicitud.usuario.id, editarClase[1], editarClase[2], contenido);
      respuesta.writeHead(clase ? 200 : 404);
      respuesta.end(JSON.stringify(clase ? { clase } : { mensaje: "Clase o curso no encontrado." }));
      return true;
    }
    if (clases) {
      if (solicitud.method === "POST") {
        const contenido = await leerJson(solicitud, { limite: 32768 });
        const clase = await servicio.crearClase(solicitud.tokenAcceso, solicitud.usuario.id, clases[1], contenido);
        respuesta.writeHead(clase ? 201 : 404);
        respuesta.end(JSON.stringify(clase ? { clase } : { mensaje: "Curso no encontrado." }));
        return true;
      }
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.listarClases(solicitud.tokenAcceso, solicitud.usuario.id, clases[1], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Curso no encontrado." }));
      return true;
    }
    if (inscripcion) {
      if (solicitud.method === "DELETE") {
        const participante = await servicio.retirar(solicitud.tokenAcceso, solicitud.usuario.id, inscripcion[1], inscripcion[2]);
        respuesta.writeHead(participante ? 204 : 404);
        respuesta.end(participante ? undefined : JSON.stringify({ mensaje: "Curso o usuario no encontrado." }));
        return true;
      }
      const contenido = await leerJson(solicitud);
      const participante = await servicio.inscribir(solicitud.tokenAcceso, solicitud.usuario.id, inscripcion[1], inscripcion[2], contenido);
      respuesta.writeHead(participante ? 200 : 404);
      respuesta.end(JSON.stringify(participante ? { participante } : { mensaje: "Curso o usuario no encontrado." }));
      return true;
    }
    if (solicitud.method === "POST") {
      const contenido = await leerJson(solicitud, { limite: 32768 });
      const curso = await servicio.crear(solicitud.tokenAcceso, solicitud.usuario.id, contenido);
      respuesta.writeHead(201);
      respuesta.end(JSON.stringify({ curso }));
      return true;
    }
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = await servicio.listar(solicitud.tokenAcceso, solicitud.usuario.id, cursor);
    respuesta.writeHead(200);
    respuesta.end(JSON.stringify(datos));
  } catch (error) {
    const estado = [400, 401, 403, 409, 413, 415].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio academico no esta disponible."
      : estado === 400 ? "Los datos de la solicitud no son validos."
      : estado === 409 ? (inscripcion ? "La inscripcion requiere un curso y usuario activos y un rol vigente." : "Ya existe un curso con ese codigo en la institucion.")
      : estado === 413 ? "El contenido supera el limite permitido."
      : estado === 415 ? "Se requiere contenido JSON."
      : "No se pudo autorizar el acceso a los cursos." }));
  }
  return true;
}

module.exports = { atenderAcademico };
