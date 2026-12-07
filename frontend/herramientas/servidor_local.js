import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const rutas = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/acceso/retorno", ["index.html", "text/html; charset=utf-8"]],
  ["/estilos.css", ["estilos.css", "text/css; charset=utf-8"]],
  ["/configuracion.json", ["configuracion.json", "application/json; charset=utf-8"]],
  ...["aplicacion", "control_acceso", "control_cursos", "control_clases", "control_tareas", "control_entrega", "control_calificacion", "control_materiales", "control_adjuntos", "control_evaluaciones", "control_resultado", "control_intento", "control_sesion", "reproductor_clase", "control_notificaciones", "gestion_sesion", "control_revision", "control_revision_adjuntos", "control_resultados_docente", "gestion_tareas", "gestion_cursos", "gestion_inscripciones", "gestion_clases", "gestion_evaluaciones", "gestion_preguntas", "carga_materiales", "consulta_usuarios", "gestion_perfil", "cliente_api", "sesion_cognito"].map(nombre => [`/src/${nombre}.js`, [`src/${nombre}.js`, "text/javascript; charset=utf-8"]])
]);

export function crearAtendedorInterfaz({ leer = readFile } = {}) {
  return async (solicitud, respuesta) => {
    respuesta.setHeader("Cache-Control", "no-store");
    respuesta.setHeader("X-Content-Type-Options", "nosniff");
    respuesta.setHeader("Referrer-Policy", "no-referrer");
    respuesta.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net/npm/hls.js@1.6.19/dist/hls.min.mjs; media-src 'self' blob: https://*.kinesisvideo.us-east-2.amazonaws.com; style-src 'self'; connect-src 'self' https: http://localhost:* http://127.0.0.1:*; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'");
    if (!["GET", "HEAD"].includes(solicitud.method)) {
      respuesta.setHeader("Allow", "GET, HEAD");
      respuesta.writeHead(405);
      respuesta.end();
      return;
    }
    let archivo;
    try { archivo = rutas.get(new URL(solicitud.url, "http://localhost").pathname); } catch {}
    if (!archivo) {
      respuesta.writeHead(404);
      respuesta.end();
      return;
    }
    try {
      const contenido = await leer(new URL(`../${archivo[0]}`, import.meta.url));
      respuesta.setHeader("Content-Type", archivo[1]);
      respuesta.writeHead(200);
      respuesta.end(solicitud.method === "HEAD" ? undefined : contenido);
    } catch {
      respuesta.writeHead(503);
      respuesta.end();
    }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const puerto = Number(process.env.PORT || 5173);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) throw new Error("El puerto de la interfaz no es valido.");
  const servidor = http.createServer(crearAtendedorInterfaz());
  servidor.listen(puerto, "127.0.0.1", () => { console.log(`Interfaz disponible en http://127.0.0.1:${puerto}`); });
  for (const senal of ["SIGTERM", "SIGINT"]) process.once(senal, () => { servidor.close(); });
}
