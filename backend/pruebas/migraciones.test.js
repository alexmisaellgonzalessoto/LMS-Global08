const assert = require("node:assert/strict");
const { test } = require("node:test");
const { mkdtemp, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { PGlite } = require("@electric-sql/pglite");
const { leerMigraciones, aplicarMigraciones } = require("../herramientas/migrar");
function conexion(datos, migraciones, opciones = {}) {
  const llamadas = [], liberaciones = [];
  return { llamadas, liberaciones, pool: { connect: async () => ({ query: async (sql, parametros) => {
    llamadas.push(sql);
    if (sql.includes("pg_try_advisory_lock")) return { rows: [{ adquirido: opciones.bloqueo !== false }] };
    if (sql.includes("pg_advisory_unlock")) return { rows: [] };
    if (migraciones.some(m => m.sql === sql)) { await datos.exec(sql); return { rows: [] }; }
    return datos.query(sql, parametros);
  }, release: destruir => liberaciones.push(destruir) }) } };
}
test("Lee las 16 migraciones en orden y produce huellas reproducibles", async () => {
  const migraciones = await leerMigraciones(); assert.equal(migraciones.length, 16);
  assert.equal(migraciones[0].nombre, "001_instituciones_usuarios.sql");
  assert.equal(migraciones.at(-1).nombre, "016_envios_notificaciones.sql");
  assert.deepEqual(await leerMigraciones(), migraciones);
  assert.ok(migraciones.every(m => /^[a-f0-9]{64}$/.test(m.sha256)));
});
test("Aplica el esquema real, registra el historial y no repite migraciones", async t => {
  const datos = new PGlite(); t.after(() => datos.close());
  const migraciones = await leerMigraciones(), p = conexion(datos, migraciones);
  const primera = await aplicarMigraciones(p.pool, migraciones); assert.equal(primera.aplicadas.length, 16);
  assert.equal((await datos.query("SELECT count(*)::int AS cantidad FROM public.lms_migraciones")).rows[0].cantidad, 16);
  assert.ok((await datos.query("SELECT to_regclass('public.usuarios') AS tabla")).rows[0].tabla);
  const segunda = await aplicarMigraciones(p.pool, migraciones); assert.deepEqual(segunda, { aplicadas: [], existentes: 16 });
  assert.deepEqual(p.liberaciones, [true, true]);
  const modificadas = migraciones.map((m, i) => i === 0 ? { ...m, sha256: "0".repeat(64) } : m);
  await assert.rejects(aplicarMigraciones(p.pool, modificadas), /historial no coincide/);
  await assert.rejects(aplicarMigraciones(p.pool, migraciones.slice(1)), /historial no coincide/);
});
test("Un fallo revierte el SQL y su registro y permite reintentar desde el ultimo exito", async t => {
  const datos = new PGlite(); t.after(() => datos.close());
  const primera = { nombre: "001_prueba.sql", sha256: "a".repeat(64), sql: "CREATE TABLE primera (id integer);" };
  const segunda = { nombre: "002_prueba.sql", sha256: "b".repeat(64), sql: "CREATE TABLE segunda (id integer); SELECT * FROM tabla_inexistente;" };
  const migraciones = [primera, segunda], p = conexion(datos, migraciones);
  await assert.rejects(aplicarMigraciones(p.pool, migraciones), /002_prueba.sql/);
  assert.equal((await datos.query("SELECT to_regclass('public.segunda') AS tabla")).rows[0].tabla, null);
  assert.deepEqual((await datos.query("SELECT nombre FROM public.lms_migraciones")).rows, [{ nombre: primera.nombre }]);
  segunda.sql = "CREATE TABLE segunda (id integer);";
  assert.deepEqual(await aplicarMigraciones(p.pool, migraciones), { aplicadas: [segunda.nombre], existentes: 1 });
});
test("Una ejecucion concurrente se detiene antes de escribir y libera la conexion", async () => {
  const p = conexion(null, [], { bloqueo: false }); await assert.rejects(aplicarMigraciones(p.pool, []), /otra ejecucion/);
  assert.equal(p.llamadas.length, 1); assert.deepEqual(p.liberaciones, [true]);
});
test("Rechaza numeracion incompleta y transacciones anidadas antes de conectar", async () => {
  for (const [nombre, sql] of [["002_salto.sql", "BEGIN; SELECT 1; COMMIT;"], ["001_invalida.sql", "SELECT 1;"], ["001_anidada.sql", "BEGIN; COMMIT; BEGIN; SELECT 1; COMMIT;"]]) {
    const directorio = await mkdtemp(join(tmpdir(), "lms-migraciones-")); await writeFile(join(directorio, nombre), sql);
    await assert.rejects(leerMigraciones(directorio));
  }
});
test("Las huellas son iguales con saltos de linea de Windows y Linux", async () => {
  const a = await mkdtemp(join(tmpdir(), "lms-sql-a-")), b = await mkdtemp(join(tmpdir(), "lms-sql-b-"));
  await writeFile(join(a, "001_prueba.sql"), "BEGIN;\nSELECT 1;\nCOMMIT;\n");
  await writeFile(join(b, "001_prueba.sql"), "BEGIN;\r\nSELECT 1;\r\nCOMMIT;\r\n");
  assert.deepEqual(await leerMigraciones(a), await leerMigraciones(b));
});
