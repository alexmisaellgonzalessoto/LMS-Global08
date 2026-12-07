const { leerJson } = require("./lectura_json");

async function atenderTareas(solicitud, respuesta, ruta, servicio) {
  const curso = /^\/api\/tareas\/cursos\/([^/]+)$/.exec(ruta);
  const publicacion = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)\/publicacion$/.exec(ruta);
  const entrega = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)\/mi-entrega$/.exec(ruta);
  const revision = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)\/entregas$/.exec(ruta);
  const calificacion = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)\/entregas\/([^/]+)\/calificacion$/.exec(ruta);
  const notaPropia = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)\/mi-calificacion$/.exec(ruta);
  const edicion = /^\/api\/tareas\/cursos\/([^/]+)\/([^/]+)$/.exec(ruta);
  if (!curso && !publicacion && !entrega && !revision && !calificacion && !notaPropia && !edicion) return false;
  const permitidos = edicion ? ["PUT"] : notaPropia ? ["GET"] : calificacion ? ["PUT"] : revision ? ["GET"] : publicacion ? ["PUT"] : entrega ? ["GET", "PUT"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (edicion) {
      const contenido = await leerJson(solicitud, { limite: 65536 });
      const datos = await servicio.editar(solicitud.tokenAcceso, solicitud.usuario.id, edicion[1], edicion[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { tarea: datos } : { mensaje: "Tarea o curso no encontrado." }));
      return true;
    }
    if (notaPropia) {
      const datos = await servicio.consultarCalificacion(solicitud.tokenAcceso, solicitud.usuario.id, notaPropia[1], notaPropia[2]);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { calificacion: datos } : { mensaje: "Calificacion no encontrada." }));
      return true;
    }
    if (calificacion) {
      const contenido = await leerJson(solicitud, { limite: 32768 });
      const datos = await servicio.calificar(solicitud.tokenAcceso, solicitud.usuario.id, calificacion[1], calificacion[2], calificacion[3], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { calificacion: datos } : { mensaje: "Entrega, tarea o curso no encontrado." }));
      return true;
    }
    if (revision) {
      const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
      const datos = await servicio.listarEntregas(solicitud.tokenAcceso, solicitud.usuario.id, revision[1], revision[2], cursor);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Tarea o curso no encontrado." }));
      return true;
    }
    if (entrega) {
      if (solicitud.method === "GET") {
        const datos = await servicio.consultarEntrega(solicitud.tokenAcceso, solicitud.usuario.id, entrega[1], entrega[2]);
        respuesta.writeHead(datos ? 200 : 404);
        respuesta.end(JSON.stringify(datos ? { entrega: datos } : { mensaje: "Entrega no encontrada." }));
        return true;
      }
      const contenido = await leerJson(solicitud, { limite: 131072 });
      const datos = await servicio.entregar(solicitud.tokenAcceso, solicitud.usuario.id, entrega[1], entrega[2], contenido);
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos ? { entrega: datos } : { mensaje: "Tarea o curso no encontrado." }));
      return true;
    }
    if (publicacion) {
      const contenido = await leerJson(solicitud);
      const tarea = await servicio.publicar(solicitud.tokenAcceso, solicitud.usuario.id, publicacion[1], publicacion[2], contenido);
      respuesta.writeHead(tarea ? 200 : 404);
      respuesta.end(JSON.stringify(tarea ? { tarea } : { mensaje: "Tarea o curso no encontrado." }));
      return true;
    }
    if (solicitud.method === "POST") {
      const contenido = await leerJson(solicitud, { limite: 65536 });
      const tarea = await servicio.crear(solicitud.tokenAcceso, solicitud.usuario.id, curso[1], contenido);
      respuesta.writeHead(tarea ? 201 : 404);
      respuesta.end(JSON.stringify(tarea ? { tarea } : { mensaje: "Curso no encontrado." }));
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
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio de tareas no esta disponible."
      : estado === 400 ? "Los datos de la solicitud no son validos."
      : estado === 409 ? (edicion ? "Solo se editan tareas en borrador con fecha limite futura." : calificacion ? "Solo se puede calificar despues del cierre de la tarea." : entrega ? "El plazo de entrega ya vencio." : "No se puede publicar una tarea cuya fecha limite ya vencio.")
      : estado === 413 ? "El contenido supera el limite permitido."
      : estado === 415 ? "Se requiere contenido JSON." : "No se pudo autorizar el acceso a las tareas." }));
  }
  return true;
}

module.exports = { atenderTareas };
