import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const fuente = fileURLToPath(new URL("../", import.meta.url));

export function validarConfiguracion(datos) {
  const entrada = datos?.frontend_configuracion?.value ?? datos;
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) throw new Error("La configuracion publica no es valida.");
  if (entrada.region !== undefined && entrada.region !== "us-east-2") throw new Error("La region debe ser us-east-2.");
  if (entrada.retorno_ruta !== undefined && entrada.retorno_ruta !== "/acceso/retorno") throw new Error("La ruta de retorno no es valida.");
  let api, acceso;
  try { api = new URL(entrada.api_base); acceso = new URL(entrada.acceso_base); } catch { throw new Error("Faltan direcciones publicas validas de API y Cognito."); }
  if (api.protocol !== "https:" || api.username || api.password || api.search || api.hash || api.port ||
      !/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(api.hostname) ||
      !/^\/(?:[a-zA-Z0-9_-]+\/?)*$/.test(api.pathname) ||
      (/\.execute-api\./.test(api.hostname) && !/\.execute-api\.us-east-2\.amazonaws\.com$/.test(api.hostname))) throw new Error("La direccion HTTPS de la API no es valida para el paquete.");
  if (acceso.protocol !== "https:" || acceso.username || acceso.password || acceso.port || acceso.pathname !== "/" || acceso.search || acceso.hash ||
      !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.auth\.us-east-2\.amazoncognito\.com$/.test(acceso.hostname) ||
      typeof entrada.cliente_id !== "string" || !/^[a-z0-9]{1,128}$/.test(entrada.cliente_id)) throw new Error("La configuracion publica de Cognito no es valida.");
  return { api_base: api.href.replace(/\/$/, ""), acceso_base: acceso.origin, cliente_id: entrada.cliente_id };
}

export async function empaquetar({ configuracion, destino } = {}) {
  if (typeof configuracion !== "string" || !configuracion || typeof destino !== "string" || !destino) throw new Error("Indica --configuracion y --destino.");
  const salida = resolve(destino), relacion = relative(fuente, salida);
  if (!relacion || (!isAbsolute(relacion) && relacion !== ".." && !relacion.startsWith(`..${sep}`) && !relacion.startsWith(`dist${sep}`)) ||
      relative(salida, fuente) === "" || (!isAbsolute(relative(salida, fuente)) && !relative(salida, fuente).startsWith(`..${sep}`) && relative(salida, fuente) !== "..")) throw new Error("El destino no puede reemplazar el codigo del proyecto.");
  const rutaConfiguracion = resolve(configuracion), informacion = await lstat(rutaConfiguracion);
  if (!informacion.isFile() || informacion.size > 16384) throw new Error("Usa un archivo JSON de configuracion publica de hasta 16384 bytes.");
  const publica = validarConfiguracion(JSON.parse(await readFile(rutaConfiguracion, "utf8")));
  const modulos = (await readdir(join(fuente, "src"))).filter(nombre => /^[a-z_]+\.js$/.test(nombre)).sort();
  const archivos = new Map();
  for (const ruta of ["index.html", "estilos.css", ...modulos.map(nombre => `src/${nombre}`)]) {
    const origen = join(fuente, ruta);
    if (!(await lstat(origen)).isFile()) throw new Error("El paquete solo admite archivos regulares.");
    archivos.set(ruta, await readFile(origen));
  }
  archivos.set("configuracion.json", Buffer.from(JSON.stringify(publica, null, 2) + "\n"));
  const manifiesto = { version: 1, archivos: [...archivos].map(([ruta, contenido]) => ({ ruta, bytes: contenido.length, sha256: createHash("sha256").update(contenido).digest("hex") })) };
  await mkdir(dirname(salida), { recursive: true });
  await mkdir(salida);
  await mkdir(join(salida, "src"));
  for (const [ruta, contenido] of archivos) await writeFile(join(salida, ruta), contenido, { flag: "wx" });
  await writeFile(join(salida, "manifiesto.json"), JSON.stringify(manifiesto, null, 2) + "\n", { flag: "wx" });
  return { destino: salida, archivos: archivos.size, manifiesto };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argumentos = process.argv.slice(2);
    if (argumentos.length !== 4 || argumentos[0] !== "--configuracion" || argumentos[2] !== "--destino") throw new Error("Uso: npm run empaquetar -- --configuracion archivo.json --destino carpeta-nueva");
    const resultado = await empaquetar({ configuracion: argumentos[1], destino: argumentos[3] });
    console.log(`Paquete preparado: ${resultado.archivos} archivos y manifiesto en ${resultado.destino}`);
  } catch (error) { console.error(error.code === "EEXIST" ? "El destino ya existe. Elige una carpeta nueva para conservar su contenido." : "No se pudo preparar el paquete. Revisa la configuracion publica y el destino."); process.exitCode = 1; }
}
