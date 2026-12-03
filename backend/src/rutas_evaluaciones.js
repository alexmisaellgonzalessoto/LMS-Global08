async function atenderEvaluaciones(solicitud, respuesta, ruta, servicio) {
  const curso = /^\/api\/evaluaciones\/cursos\/([^/]+)$/.exec(ruta);
  if (!curso) return false;
  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = await servicio.listar(solicitud.tokenAcceso, solicitud.usuario.id, curso[1], cursor);
    respuesta.writeHead(datos ? 200 : 404);
    respuesta.end(JSON.stringify(datos || { mensaje: "Curso no encontrado." }));
  } catch (error) {
    const estado = [400, 401, 403].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "El servicio de evaluaciones no esta disponible."
      : estado === 400 ? "Los parametros de la consulta no son validos." : "No se pudo autorizar el acceso a las evaluaciones." }));
  }
  return true;
}

module.exports = { atenderEvaluaciones };
