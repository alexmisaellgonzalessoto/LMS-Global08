async function atenderUsuarios(solicitud, respuesta, ruta, perfiles) {
  const listado = ruta === "/api/usuarios";
  if (!listado && ruta !== "/api/usuarios/perfil") {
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
      : await perfiles.obtener(solicitud.tokenAcceso, solicitud.usuario.id);
    if (!datos) {
      respuesta.writeHead(403);
      respuesta.end(JSON.stringify({ mensaje: "El usuario no tiene permiso para realizar esta consulta." }));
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
      : estado === 400 ? "El cursor de paginacion no es valido."
      : "No se pudo autorizar el acceso al perfil." }));
  }
  return true;
}

module.exports = { atenderUsuarios };
