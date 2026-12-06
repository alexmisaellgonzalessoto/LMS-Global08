const { open } = require("node:fs/promises");
const { crearRecuperadorArchivos } = require("./recuperar_archivos_fallidos");

async function leerRegistroFallido(ruta) {
  const archivo = await open(ruta, "r");
  try {
    const limite = 1024 * 1024;
    const datos = await archivo.stat();
    if (!datos.isFile() || datos.size === 0 || datos.size > limite) {
      throw new Error("El registro debe ser un archivo JSON de hasta 1 MiB.");
    }
    const contenido = Buffer.alloc(limite + 1);
    let total = 0;
    while (total < contenido.length) {
      const lectura = await archivo.read(contenido, total, contenido.length - total, null);
      if (lectura.bytesRead === 0) break;
      total += lectura.bytesRead;
    }
    if (total === 0 || total > limite) throw new Error("El registro debe ser un archivo JSON de hasta 1 MiB.");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contenido.subarray(0, total)));
  } finally {
    await archivo.close();
  }
}

async function ejecutarRecuperacionArchivo({
  argumentos = process.argv.slice(2),
  arnFuncion = process.env.ARCHIVOS_FUNCION_ARN,
  bucket = process.env.S3_MATERIALES_BUCKET,
  leer = leerRegistroFallido,
  crearRecuperador = crearRecuperadorArchivos
} = {}) {
  if (!Array.isArray(argumentos) || argumentos.length !== 1 ||
      typeof argumentos[0] !== "string" || !argumentos[0].trim()) {
    throw new Error("Indique la ruta de un unico registro JSON de archivos fallidos.");
  }
  const registro = await leer(argumentos[0]);
  const recuperar = crearRecuperador({ arnFuncion, bucket });
  return recuperar(registro);
}

if (require.main === module) {
  ejecutarRecuperacionArchivo().then(resultado => {
    console.log(JSON.stringify(resultado));
  }).catch(() => {
    console.error("No se pudo recuperar el evento de archivos. El registro se conserva para revision.");
    process.exitCode = 1;
  });
}

module.exports = { leerRegistroFallido, ejecutarRecuperacionArchivo };
