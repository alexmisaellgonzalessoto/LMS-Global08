const assert = require("node:assert/strict");
const { test } = require("node:test");
const { readFile, mkdtemp, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");
const { PGlite } = require("@electric-sql/pglite");
const { validarInicio, inicializarInstitucion } = require("../herramientas/inicializar_institucion");
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const entrada = () => ({ institucion: { id: id(1), codigo: "grupo8", nombre: "Institucion de prueba" }, administrador: { id: id(2), cognito_sub: id(3), correo: "ADMIN@example.com", nombre: "Responsable" } });
async function preparar(t) {
  const datos = new PGlite(); t.after(() => datos.close());
  for (const nombre of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) await datos.exec(await readFile(join(__dirname, "../migraciones", nombre), "utf8"));
  const liberaciones = [], pool = { connect: async () => ({ query: (sql, valores) => datos.query(sql, valores), release: e => liberaciones.push(e) }) };
  return { datos, pool, liberaciones };
}
test("Crea la institucion y su administrador y permite repetir el inicio sin duplicar", async t => {
  const p = await preparar(t); assert.equal((await inicializarInstitucion(p.pool, entrada())).creada, true);
  assert.equal((await inicializarInstitucion(p.pool, entrada())).creada, false);
  assert.deepEqual((await p.datos.query("SELECT codigo FROM instituciones")).rows, [{ codigo: "GRUPO8" }]);
  assert.deepEqual((await p.datos.query("SELECT correo FROM usuarios")).rows, [{ correo: "admin@example.com" }]);
  assert.deepEqual((await p.datos.query("SELECT rol FROM usuarios_roles")).rows, [{ rol: "administradores" }]);
  assert.equal(p.liberaciones.length, 2);
});
test("No cambia nombres, identidad, correo o rol de una cuenta ya inicializada", async t => {
  const p = await preparar(t); await inicializarInstitucion(p.pool, entrada());
  for (const modificar of [e => { e.administrador.cognito_sub = id(9); }, e => { e.administrador.nombre = "Otro"; }, e => { e.administrador.correo = "otro@example.com"; }, e => { e.institucion.nombre = "Otra"; }]) {
    const e = entrada(); modificar(e); await assert.rejects(inicializarInstitucion(p.pool, e));
  }
  assert.equal((await p.datos.query("SELECT nombre FROM usuarios")).rows[0].nombre, "Responsable");
});
test("Una identidad Cognito ocupada revierte tambien la nueva institucion", async t => {
  const p = await preparar(t); await inicializarInstitucion(p.pool, entrada());
  const otra = entrada(); otra.institucion = { id: id(4), codigo: "OTRA", nombre: "Otra" }; otra.administrador.id = id(5);
  await assert.rejects(inicializarInstitucion(p.pool, otra));
  assert.equal((await p.datos.query("SELECT count(*)::int AS cantidad FROM instituciones")).rows[0].cantidad, 1);
});
test("No reinicializa una institucion desactivada ni una cuenta sin su rol", async t => {
  const p = await preparar(t); await inicializarInstitucion(p.pool, entrada());
  await p.datos.query("UPDATE instituciones SET activa = false"); await assert.rejects(inicializarInstitucion(p.pool, entrada()));
  await p.datos.query("UPDATE instituciones SET activa = true"); await p.datos.query("DELETE FROM usuarios_roles");
  await assert.rejects(inicializarInstitucion(p.pool, entrada())); assert.equal((await p.datos.query("SELECT count(*)::int AS cantidad FROM usuarios_roles")).rows[0].cantidad, 0);
});
test("Valida campos y rechaza privilegios u opciones adicionales antes de conectar", async () => {
  for (const modificar of [e => { e.administrador.rol = "docentes"; }, e => { e.institucion.id = "otro"; }, e => { e.administrador.correo = "sin-correo"; }, e => { e.administrador.nombre = " "; }, e => { e.institucion.codigo = "codigo con espacios"; }]) {
    const e = entrada(); modificar(e); await assert.rejects(inicializarInstitucion({ connect: () => assert.fail("No debe conectarse") }, e));
  }
  assert.equal(validarInicio(entrada()).administrador.correo, "admin@example.com");
});
test("El plan valida los datos sin conexion ni exponer el correo del administrador", async () => {
  const carpeta = await mkdtemp(join(tmpdir(), "lms-inicio-")), archivo = join(carpeta, "inicio.json"); await writeFile(archivo, JSON.stringify(entrada()));
  const resultado = spawnSync(process.execPath, [join(__dirname, "../herramientas/inicializar_institucion.js"), "--plan", archivo], { encoding: "utf8", env: { ...process.env, DB_HOST: "", DB_USER: "", DB_PASSWORD: "" } });
  assert.equal(resultado.status, 0); assert.equal(JSON.parse(resultado.stdout).conexion, false); assert.ok(!resultado.stdout.includes("ADMIN@example.com"));
});
