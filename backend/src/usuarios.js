const { leerJson } = require("./lectura_json");

async function atenderUsuarios(solicitud, respuesta, ruta, perfiles) {
  const listado = ruta === "/api/usuarios";
  const rutaRoles = /^\/api\/usuarios\/([^/]+)\/roles$/.exec(ruta);
  const rutaEstado = /^\/api\/usuarios\/([^/]+)\/estado$/.exec(ruta);
  const detalle = ruta !== "/api/usuarios/perfil" && /^\/api\/usuarios\/([^/]+)$/.exec(ruta);
  if (!listado && !detalle && !rutaRoles && !rutaEstado && ruta !== "/api/usuarios/perfil") {
    return false;
  }

  const editar = ruta === "/api/usuarios/perfil" && solicitud.method === "PATCH";
  const gestionar = rutaRoles || rutaEstado;
  const editarGestion = gestionar && solicitud.method === "PUT";
  if ((gestionar && !editarGestion) || (!gestionar && solicitud.method !== "GET" && !editar)) {
    respuesta.setHeader("Allow", gestionar ? "PUT" : ruta === "/api/usuarios/perfil" ? "GET, PATCH" : "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }

  try {
    if (editarGestion) {
      const contenido = await leerJson(solicitud);
      const campo = rutaRoles ? "roles" : "activo";
      if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
          Object.keys(contenido).length !== 1 || !Object.hasOwn(contenido, campo)) {
        throw Object.assign(new Error("El contenido de la solicitud no es valido."), { estado: 400 });
      }
      const usuario = rutaRoles
        ? await perfiles.cambiarRoles(solicitud.tokenAcceso, solicitud.usuario.id, rutaRoles[1], contenido.roles)
        : await perfiles.cambiarEstado(solicitud.tokenAcceso, solicitud.usuario.id, rutaEstado[1], contenido.activo);
      respuesta.writeHead(usuario ? 200 : 404);
      respuesta.end(JSON.stringify(usuario ? { usuario } : { mensaje: "Usuario no encontrado." }));
      return true;
    }
    if (editar) {
      const contenido = await leerJson(solicitud);
      if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
          Object.keys(contenido).length !== 1 || !Object.hasOwn(contenido, "nombre")) {
        throw Object.assign(new Error("Solo se permite modificar el nombre."), { estado: 400 });
      }
      const usuario = await perfiles.actualizarNombre(solicitud.tokenAcceso, solicitud.usuario.id, contenido.nombre);
      respuesta.writeHead(usuario ? 200 : 403);
      respuesta.end(JSON.stringify(usuario ? { usuario } : { mensaje: "El usuario no tiene un perfil activo en su institucion." }));
      return true;
    }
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
    const estado = [400, 401, 403, 413, 415].includes(error.estado) ? error.estado : 503;
    if (estado === 401) respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503
      ? "El servicio de perfiles no esta disponible."
      : estado === 413 ? "El contenido supera el limite de 4096 bytes."
      : estado === 415 ? "Se requiere contenido JSON."
      : estado === 400 ? "Los parametros de la consulta no son validos."
      : "No se pudo autorizar el acceso al perfil." }));
  }
  return true;
}

module.exports = { atenderUsuarios };
