const { leerJson } = require("./lectura_json");

async function atenderNotificaciones(solicitud, respuesta, ruta, servicio) {
  const lectura = /^\/api\/notificaciones\/([^/]+)\/lectura$/.exec(ruta);
  if (ruta !== "/api/notificaciones" && !lectura) return false;
  const permitido = lectura ? "PUT" : "GET";
  if (solicitud.method !== permitido) {
    respuesta.setHeader("Allow", permitido);
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (lectura) {
      const datos = await servicio.marcarLeida(solicitud.tokenAcceso, solicitud.usuario.id, lectura[1], await leerJson(solicitud));
      respuesta.writeHead(datos ? 200 : 404);
      respuesta.end(JSON.stringify(datos || { mensaje: "Notificacion no encontrada." }));
      return true;
    }
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = await servicio.listar(solicitud.tokenAcceso, solicitud.usuario.id, cursor);
    respuesta.writeHead(200);
    respuesta.end(JSON.stringify(datos));
  } catch (error) {
    const estado = [400, 403, 413, 415].includes(error.estado) ? error.estado : 503;
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "No se pudieron procesar las notificaciones." : error.message }));
  }
  return true;
}

module.exports = { atenderNotificaciones };
