async function atenderUsuarios(solicitud, respuesta, ruta, perfiles) {
  const listado = ruta === "/api/usuarios";
  const detalle = ruta !== "/api/usuarios/perfil" && /^\/api\/usuarios\/([^/]+)$/.exec(ruta);
  if (!listado && !detalle && ruta !== "/api/usuarios/perfil") {
    return false;
  }

  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }

  try {
    const cursor = new URL(solicitud.url, "http://localhost").searchParams.get("despues");
    const datos = listado
      ? await perfiles.listar(solicitud.tokenAcceso, solicitud.usuario.id, cursor)
      : detalle ? await perfiles.consultar(solicitud.tokenAcceso, solicitud.usuario.id, detalle[1])
      : await perfiles.obtener(solicitud.tokenAcceso, solicitud.usuario.id);
    if (!datos) {
      respuesta.writeHead(detalle ? 404 : 403);
      respuesta.end(JSON.stringify({ mensaje: detalle ? "Usuario no encontrado." : "El usuario no tiene permiso para realizar esta consulta." }));
      return true;
    }
    respuesta.writeHead(200);
    respuesta.end(JSON.stringify(listado ? datos : { usuario: datos }));
  } catch (error) {
    const estado = [400, 401, 403].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503
      ? "El servicio de perfiles no esta disponible."
      : estado === 400 ? "Los parametros de la consulta no son validos."
      : "No se pudo autorizar el acceso al perfil." }));
  }
  return true;
}

module.exports = { atenderUsuarios };
