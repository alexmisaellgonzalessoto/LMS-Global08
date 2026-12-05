async function atenderSesiones(solicitud, respuesta, ruta, servicio) {
  const coincidencia = /^\/api\/streaming\/cursos\/([^/]+)\/clases\/([^/]+)\/sesion$/.exec(ruta);
  if (!coincidencia) return false;
  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    const sesion = await servicio.consultar(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2]);
    respuesta.writeHead(sesion ? 200 : 404);
    respuesta.end(JSON.stringify(sesion || { mensaje: "Sesion, clase o curso no encontrado." }));
  } catch (error) {
    const estado = [400, 403].includes(error.estado) ? error.estado : 503;
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "No se pudo consultar la sesion en vivo." : error.message }));
  }
  return true;
}

module.exports = { atenderSesiones };
