import { lstat, readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { validarConfiguracion } from "./empaquetar.js";

export async function verificarPaquete(directorio) {
  if (typeof directorio !== "string" || !directorio) throw new Error("Indica la carpeta del paquete.");
  const base = resolve(directorio);
  if (!(await lstat(base)).isDirectory()) throw new Error("El paquete debe ser una carpeta regular.");
  if (!(await lstat(join(base, "src"))).isDirectory()) throw new Error("La carpeta de modulos no es valida.");
  async function leer(ruta, limite) {
    const archivo = join(base, ruta), datos = await lstat(archivo);
    if (!datos.isFile() || datos.size > limite) throw new Error(`Archivo no valido: ${ruta}`);
    return readFile(archivo);
  }
  const manifiesto = JSON.parse((await leer("manifiesto.json", 131072)).toString("utf8"));
  if (manifiesto?.version !== 1 || !Array.isArray(manifiesto.archivos) || manifiesto.archivos.length < 4 || manifiesto.archivos.length > 200) throw new Error("El manifiesto no es valido.");
  const contenidos = new Map();
  for (const archivo of manifiesto.archivos) {
    if (!archivo || typeof archivo.ruta !== "string" || !/^(index\.html|estilos\.css|configuracion\.json|src\/[a-z_]+\.js)$/.test(archivo.ruta) ||
        contenidos.has(archivo.ruta) || !Number.isSafeInteger(archivo.bytes) || archivo.bytes < 1 || archivo.bytes > 2097152 ||
        typeof archivo.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(archivo.sha256)) throw new Error("El manifiesto contiene una entrada no valida.");
    const contenido = await leer(archivo.ruta, 2097152);
    if (contenido.length !== archivo.bytes || createHash("sha256").update(contenido).digest("hex") !== archivo.sha256) throw new Error(`El archivo no coincide con el manifiesto: ${archivo.ruta}`);
    contenidos.set(archivo.ruta, contenido);
  }
  for (const ruta of ["index.html", "estilos.css", "configuracion.json", "src/aplicacion.js"]) {
    if (!contenidos.has(ruta)) throw new Error(`Falta un archivo necesario: ${ruta}`);
  }
  const encontrados = [...(await readdir(base)).filter(n => n !== "src"), ...(await readdir(join(base, "src"))).map(n => `src/${n}`)].sort();
  const esperados = [...contenidos.keys(), "manifiesto.json"].sort();
  if (JSON.stringify(encontrados) !== JSON.stringify(esperados)) throw new Error("El paquete contiene archivos que no figuran en el manifiesto.");
  const configuracion = JSON.parse(contenidos.get("configuracion.json").toString("utf8"));
  const publica = validarConfiguracion(configuracion);
  if (JSON.stringify(Object.keys(configuracion).sort()) !== JSON.stringify(Object.keys(publica).sort())) throw new Error("La configuracion contiene campos ajenos a la interfaz.");
  for (const [ruta, contenido] of contenidos) {
    if (!ruta.startsWith("src/")) continue;
    for (const coincidencia of contenido.toString("utf8").matchAll(/(?:from\s*|import\s*\(\s*)["'](\.[^"']+)["']/g)) {
      if (!/^\.\/[a-z_]+\.js$/.test(coincidencia[1]) || !contenidos.has(`src/${coincidencia[1].slice(2)}`)) throw new Error(`Falta un modulo requerido por ${ruta}`);
    }
  }
  return { directorio: base, archivos: contenidos.size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error("Indica una unica carpeta de paquete.");
    const resultado = await verificarPaquete(process.argv[2]);
    console.log(`Paquete verificado: ${resultado.archivos} archivos.`);
  } catch { console.error("El paquete no supero la verificacion. Vuelve a generarlo antes del despliegue."); process.exitCode = 1; }
}
