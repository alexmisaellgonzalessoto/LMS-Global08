const { leerJson } = require("./lectura_json");

async function atenderSesiones(solicitud, respuesta, ruta, servicio) {
  const coincidencia = /^\/api\/streaming\/cursos\/([^/]+)\/clases\/([^/]+)\/sesion(\/(?:inicio|finalizacion|reproduccion))?$/.exec(ruta);
  if (!coincidencia) return false;
  const reproduciendo = coincidencia[3] === "/reproduccion";
  const cambiandoEstado = Boolean(coincidencia[3]) && !reproduciendo;
  const permitidos = reproduciendo ? ["GET"] : cambiandoEstado ? ["POST"] : ["GET", "POST"];
  if (!permitidos.includes(solicitud.method)) {
    respuesta.setHeader("Allow", permitidos.join(", "));
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }
  try {
    if (reproduciendo) {
      const enlace = await servicio.reproducir(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2]);
      respuesta.writeHead(enlace ? 200 : 404);
      respuesta.end(JSON.stringify(enlace || { mensaje: "Sesion, clase o curso no encontrado." }));
      return true;
    }
    if (cambiandoEstado) {
      const contenido = await leerJson(solicitud);
      const sesion = coincidencia[3] === "/inicio"
        ? await servicio.iniciar(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2], contenido)
        : await servicio.finalizar(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2], contenido);
      respuesta.writeHead(sesion ? 200 : 404);
      respuesta.end(JSON.stringify(sesion || { mensaje: "Sesion, clase o curso no encontrado." }));
      return true;
    }
    const creando = solicitud.method === "POST";
    const sesion = creando
      ? await servicio.programar(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2], await leerJson(solicitud))
      : await servicio.consultar(solicitud.tokenAcceso, solicitud.usuario.id, coincidencia[1], coincidencia[2]);
    respuesta.writeHead(sesion ? (creando ? 201 : 200) : 404);
    respuesta.end(JSON.stringify(sesion || { mensaje: "Sesion, clase o curso no encontrado." }));
  } catch (error) {
    const estado = [400, 403, 409, 413, 415].includes(error.estado) ? error.estado : 503;
    respuesta.writeHead(estado);
    respuesta.end(JSON.stringify({ mensaje: estado === 503 ? "No se pudo procesar la sesion en vivo." : error.message }));
  }
  return true;
}

module.exports = { atenderSesiones };
