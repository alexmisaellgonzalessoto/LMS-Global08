const { interpretarEventosArchivos } = require("./eventos_archivos_s3");
const { procesarMaterialCargado } = require("./procesar_material_cargado");
const { procesarAdjuntoCargado } = require("./procesar_adjunto_cargado");
const { crearPoolAvisos } = require("./pool_avisos");
const { crearCargasS3 } = require("./cargas_s3");

function crearAtendedorArchivos({
  bucket = process.env.S3_MATERIALES_BUCKET,
  abrirPool = crearPoolAvisos,
  crearCargas = crearCargasS3,
  procesarMaterial = procesarMaterialCargado,
  procesarAdjunto = procesarAdjuntoCargado
} = {}) {
  return async evento => {
    const archivos = interpretarEventosArchivos(evento, { bucket });
    const resumen = { disponibles: 0, ya_disponibles: 0, ignorados: 0 };
    if (archivos.length === 0) return resumen;
    let pool;
    let cargas;
    let fallo;
    try {
      cargas = crearCargas({ bucket });
      pool = await abrirPool();
      for (const archivo of archivos) {
        const procesar = archivo.tipo_recurso === "cursos" ? procesarMaterial : procesarAdjunto;
        const resultado = await procesar(pool, archivo, datos => cargas.comprobar(datos));
        if (resultado?.estado === "disponible") resumen.disponibles++;
        else if (resultado?.estado === "ya_disponible") resumen.ya_disponibles++;
        else if (resultado?.estado === "ignorado") resumen.ignorados++;
        else throw new Error("El procesamiento del archivo no devolvio un estado valido.");
      }
    } catch (error) {
      fallo = error;
    } finally {
      const cierres = await Promise.allSettled([
        Promise.resolve().then(() => pool?.end()),
        Promise.resolve().then(() => cargas?.cerrar())
      ]);
      fallo ||= cierres.find(cierre => cierre.status === "rejected")?.reason;
    }
    if (fallo) throw fallo;
    return resumen;
  };
}

const atenderEvento = crearAtendedorArchivos();

module.exports = { crearAtendedorArchivos, atenderEvento };
