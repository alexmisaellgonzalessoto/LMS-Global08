async function atenderNotificaciones(solicitud, respuesta, ruta, servicio) {
  if (ruta !== "/api/notificaciones") return false;
  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = await servicio.listar(solicitud.tokenAcceso, solicitud.usuario.id, cursor);
    respuesta.writeHead(200);
    respuesta.end(JSON.stringify(datos));
  } catch (error) {
    const estado = [400, 403].includes(error.estado) ? error.estado : 503;
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "No se pudieron consultar las notificaciones." : error.message }));
  }
  return true;
}

module.exports = { atenderNotificaciones };
