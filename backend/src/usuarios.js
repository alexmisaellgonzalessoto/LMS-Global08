async function atenderUsuarios(solicitud, respuesta, ruta, perfiles) {
  if (ruta !== "/api/usuarios/perfil") {
    return false;
  }

  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }

  try {
    const usuario = await perfiles.obtener(solicitud.tokenAcceso, solicitud.usuario.id);
    if (!usuario) {
      respuesta.writeHead(403);
      respuesta.end(JSON.stringify({ mensaje: "El usuario no tiene un perfil activo en su institucion." }));
      return true;
    }
    respuesta.writeHead(200);
    respuesta.end(JSON.stringify({ usuario }));
  } catch (error) {
    const estado = [401, 403].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503
      ? "El servicio de perfiles no esta disponible."
      : "No se pudo autorizar el acceso al perfil." }));
  }
  return true;
}

module.exports = { atenderUsuarios };
