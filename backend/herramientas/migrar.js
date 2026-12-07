const { readdir, readFile, lstat } = require("node:fs/promises");
const { join } = require("node:path");
const { createHash } = require("node:crypto");

async function leerMigraciones(directorio = join(__dirname, "../migraciones")) {
  const nombres = (await readdir(directorio)).sort();
  if (!nombres.length || nombres.some((nombre, indice) => !/^\d{3}_[a-z_]+\.sql$/.test(nombre) || Number(nombre.slice(0, 3)) !== indice + 1)) throw new Error("Las migraciones deben tener una numeracion consecutiva desde 001.");
  const migraciones = [];
  for (const nombre of nombres) {
    const ruta = join(directorio, nombre), informacion = await lstat(ruta);
    if (!informacion.isFile() || informacion.size > 1048576) throw new Error("La migracion no es un archivo SQL valido.");
    const contenido = (await readFile(ruta, "utf8")).replace(/\r\n/g, "\n");
    const transaccion = /^\s*BEGIN;([\s\S]+)COMMIT;\s*$/.exec(contenido);
    if (!transaccion || /\b(?:BEGIN|COMMIT|ROLLBACK)\s*;/i.test(transaccion[1])) throw new Error("Cada migracion debe contener una unica transaccion BEGIN y COMMIT.");
    migraciones.push({ nombre, sha256: createHash("sha256").update(contenido).digest("hex"), sql: transaccion[1] });
  }
  return migraciones;
}

async function aplicarMigraciones(pool, migraciones) {
  const cliente = await pool.connect();
  let bloqueo = false;
  try {
    bloqueo = (await cliente.query("SELECT pg_try_advisory_lock(808, 1) AS adquirido")).rows[0]?.adquirido === true;
    if (!bloqueo) throw new Error("Hay otra ejecucion de migraciones en curso.");
    await cliente.query("SET search_path TO public");
    await cliente.query("CREATE TABLE IF NOT EXISTS public.lms_migraciones (nombre text PRIMARY KEY, sha256 varchar(64) NOT NULL, aplicada_en timestamptz NOT NULL DEFAULT now())");
    await cliente.query("REVOKE ALL ON public.lms_migraciones FROM PUBLIC");
    const historial = (await cliente.query("SELECT nombre, sha256 FROM public.lms_migraciones ORDER BY nombre")).rows;
    if (historial.length > migraciones.length || historial.some((fila, indice) => fila.nombre !== migraciones[indice]?.nombre || fila.sha256 !== migraciones[indice]?.sha256)) throw new Error("El historial no coincide con las migraciones. No se aplicaron cambios nuevos.");
    const aplicadas = [];
    for (const migracion of migraciones.slice(historial.length)) {
      await cliente.query("BEGIN");
      try {
        await cliente.query(migracion.sql);
        await cliente.query("INSERT INTO public.lms_migraciones (nombre, sha256) VALUES ($1, $2)", [migracion.nombre, migracion.sha256]);
        await cliente.query("COMMIT");
        aplicadas.push(migracion.nombre);
      } catch {
        try { await cliente.query("ROLLBACK"); } catch {}
        throw new Error(`No se pudo aplicar ${migracion.nombre}. Su transaccion fue cancelada; las migraciones anteriores se conservan.`);
      }
    }
    return { aplicadas, existentes: historial.length };
  } finally {
    if (bloqueo) { try { await cliente.query("SELECT pg_advisory_unlock(808, 1)"); } catch {} }
    cliente.release(true);
  }
}

if (require.main === module) {
  (async () => {
    const modo = process.argv[2];
    if (process.argv.length !== 3 || !["--plan", "--aplicar"].includes(modo)) throw new Error("Use --plan para listar o --aplicar para ejecutar las migraciones.");
    const migraciones = await leerMigraciones();
    if (modo === "--plan") {
      console.log(JSON.stringify({ conexion: false, migraciones: migraciones.map(({ nombre, sha256 }) => ({ nombre, sha256 })) }, null, 2)); return;
    }
    const { crearPool } = require("../src/base_datos");
    const pool = crearPool();
    try { console.log(JSON.stringify(await aplicarMigraciones(pool, migraciones))); } finally { await pool.end(); }
  })().catch(() => { console.error("No se pudieron completar las migraciones. Revisa el modo, la conexion TLS, los permisos y el historial de la base de datos."); process.exitCode = 1; });
}

module.exports = { leerMigraciones, aplicarMigraciones };
