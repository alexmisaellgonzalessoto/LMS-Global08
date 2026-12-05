const { crearServicioArchivos } = require("./servicio_archivos");
const { atenderArchivos } = require("./rutas_archivos");
const http = require("node:http");
const { crearVerificador } = require("./autenticacion");
const { atenderUsuarios } = require("./usuarios");
const { crearServicioPerfiles } = require("./servicio_perfiles");
const { crearServicioCursos } = require("./servicio_cursos");
const { atenderAcademico } = require("./academico");
const { crearServicioTareas } = require("./servicio_tareas");
const { atenderTareas } = require("./rutas_tareas");
const { crearServicioEvaluaciones } = require("./servicio_evaluaciones");
const { atenderEvaluaciones } = require("./rutas_evaluaciones");
const { crearServicioSesiones } = require("./servicio_sesiones");
const { atenderSesiones } = require("./rutas_sesiones");
const { crearServicioNotificaciones } = require("./servicio_notificaciones");
const { atenderNotificaciones } = require("./rutas_notificaciones");

function crearServidor({ verificador = crearVerificador(), perfiles = crearServicioPerfiles(), cursos = crearServicioCursos(), tareas = crearServicioTareas(), evaluaciones = crearServicioEvaluaciones(), archivos = crearServicioArchivos(), sesiones = crearServicioSesiones(), notificaciones = crearServicioNotificaciones() } = {}) {
  const servidor = http.createServer(async (solicitud, respuesta) => {
    respuesta.setHeader("Content-Type", "application/json; charset=utf-8");
    respuesta.setHeader("Cache-Control", "no-store");

    const ruta = solicitud.url.split("?")[0];

    if (solicitud.method === "GET" && ruta === "/salud") {
      respuesta.writeHead(200);
      respuesta.end(JSON.stringify({
        estado: "correcto",
        servicio: process.env.SERVICIO || "lms"
      }));
      return;
    }

    if (ruta === "/api" || ruta.startsWith("/api/")) {
      const autorizacion = solicitud.headers.authorization || "";
      const coincidencia = /^Bearer ([^\s]+)$/i.exec(autorizacion);

      if (!coincidencia) {
        respuesta.setHeader("WWW-Authenticate", "Bearer");
        respuesta.writeHead(401);
        respuesta.end(JSON.stringify({ mensaje: "Se requiere un token de acceso." }));
        return;
      }

      if (!verificador) {
        respuesta.writeHead(503);
        respuesta.end(JSON.stringify({ mensaje: "La autenticacion todavia no esta configurada." }));
        return;
      }

      try {
        const identidad = await verificador.verify(coincidencia[1]);

        if (typeof identidad.sub !== "string" || !identidad.sub) {
          throw new Error("El token no identifica a un usuario.");
        }

        solicitud.usuario = {
          id: identidad.sub,
          grupos: Array.isArray(identidad["cognito:groups"]) ? identidad["cognito:groups"] : []
        };
        solicitud.tokenAcceso = coincidencia[1];
      } catch {
        respuesta.setHeader("WWW-Authenticate", "Bearer error=\"invalid_token\"");
        respuesta.writeHead(401);
        respuesta.end(JSON.stringify({ mensaje: "El token de acceso no es valido." }));
        return;
      }
    }

    if (await atenderUsuarios(solicitud, respuesta, ruta, perfiles)) {
      return;
    }
    if (await atenderAcademico(solicitud, respuesta, ruta, cursos)) {
      return;
    }
    if (await atenderTareas(solicitud, respuesta, ruta, tareas)) {
      return;
    }
    if (await atenderEvaluaciones(solicitud, respuesta, ruta, evaluaciones)) {
      return;
    }

    if (await atenderArchivos(solicitud, respuesta, ruta, archivos)) {
      return;
    }
    if (await atenderSesiones(solicitud, respuesta, ruta, sesiones)) {
      return;
    }
    if (await atenderNotificaciones(solicitud, respuesta, ruta, notificaciones)) {
      return;
    }

    respuesta.writeHead(404);
    respuesta.end(JSON.stringify({ mensaje: "Ruta no encontrada." }));
  });
  servidor.once("close", () => {
    Promise.all([perfiles, cursos, tareas, evaluaciones, archivos, sesiones, notificaciones].map(servicio => Promise.resolve().then(() => servicio.cerrar?.()))).catch(() => {
      console.error("No se pudieron cerrar los servicios de datos.");
    });
  });
  return servidor;
}

if (require.main === module) {
  const puerto = Number(process.env.PORT || 3000);

  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
    throw new Error("El puerto debe ser un entero entre 1 y 65535.");
  }

  const servidor = crearServidor();
  servidor.listen(puerto, () => {
    console.log(`Servidor iniciado en el puerto ${puerto}.`);
  });

  for (const senal of ["SIGTERM", "SIGINT"]) {
    process.once(senal, () => {
      servidor.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 10000).unref();
    });
  }
}

module.exports = { crearServidor };
