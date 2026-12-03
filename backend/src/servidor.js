const http = require("node:http");

function crearServidor() {
  return http.createServer((solicitud, respuesta) => {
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

    respuesta.writeHead(404);
    respuesta.end(JSON.stringify({ mensaje: "Ruta no encontrada." }));
  });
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
