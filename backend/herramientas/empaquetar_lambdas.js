const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { build } = require("esbuild");
const { zipSync } = require("fflate");

async function empaquetarLambdas({ destino = path.resolve(__dirname, "../dist/lambda") } = {}) {
  const entradas = [
    { nombre: "auditoria", fuente: "auditoria_eventos.js" },
    { nombre: "avisos_tareas", fuente: "receptor_avisos_tareas.js" },
    { nombre: "recordatorios", fuente: "receptor_recordatorios.js" },
    { nombre: "notificaciones", fuente: "receptor_notificaciones.js" },
    { nombre: "eventos_tareas", fuente: "receptor_eventos_tareas.js" },
    { nombre: "archivos", fuente: "receptor_archivos.js" }
  ];
  const paquetes = [];
  for (const entrada of entradas) {
    const compilado = await build({
      entryPoints: [path.resolve(__dirname, "../src", entrada.fuente)],
      outfile: path.resolve(destino, "index.js"),
      bundle: true,
      platform: "node",
      target: "node22",
      format: "cjs",
      minify: true,
      legalComments: "external",
      external: ["pg-native"],
      write: false,
      logLevel: "silent"
    });
    const archivos = {};
    for (const archivo of compilado.outputFiles) archivos[path.basename(archivo.path)] = archivo.contents;
    const contenido = zipSync(archivos, { level: 9, mtime: new Date("2020-01-01T00:00:00Z"), os: 3, attrs: 0o100644 * 65536 });
    paquetes.push({ nombre: entrada.nombre, contenido });
  }
  await fs.mkdir(destino, { recursive: true });
  const resultado = [];
  for (const paquete of paquetes) {
    const ruta = path.resolve(destino, `${paquete.nombre}.zip`);
    await fs.writeFile(ruta, paquete.contenido);
    resultado.push({ nombre: paquete.nombre, ruta, controlador: "index.atenderEvento", sha256: createHash("sha256").update(paquete.contenido).digest("hex") });
  }
  return resultado;
}

if (require.main === module) {
  empaquetarLambdas().then(paquetes => {
    console.log(JSON.stringify(paquetes, null, 2));
  }).catch(() => {
    console.error("No se pudieron preparar los paquetes de Lambda.");
    process.exitCode = 1;
  });
}

module.exports = { empaquetarLambdas };
