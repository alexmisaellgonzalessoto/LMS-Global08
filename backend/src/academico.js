async function atenderAcademico(solicitud, respuesta, ruta, servicio) {
  if (ruta !== "/api/academico/cursos") return false;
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
    const estado = [400, 401, 403].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio academico no esta disponible."
      : estado === 400 ? "El cursor de paginacion no es valido." : "No se pudo autorizar el acceso a los cursos." }));
  }
  return true;
}

module.exports = { atenderAcademico };
