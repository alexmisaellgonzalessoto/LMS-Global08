const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioPerfiles } = require("../src/servicio_perfiles");

test("La edicion del perfil modifica solo el nombre del usuario autenticado", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  const sub = "00000000-0000-4000-8000-000000000011";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, $2, 'alumno@a.invalid', 'Alumno'), ($3, gen_random_uuid(), 'alumno@b.invalid', 'Otro alumno')", [institucionA, sub, institucionB]);
  await datos.exec("SET ROLE lms_aplicacion");
  let institucion = institucionA;
  const perfiles = crearServicioPerfiles({
    resolverInstitucion: async () => institucion,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub }) }, perfiles });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const editar = (body, tipo = "application/json", autenticado = true) => fetch(`${base}/api/usuarios/perfil?usuario=otro&institucion=${institucionB}`, {
    method: "PATCH", headers: { "Content-Type": tipo, ...(autenticado ? { Authorization: "Bearer prueba" } : {}) }, body
  });

  await t.test("Guarda el nombre limpio y no modifica a otros usuarios", async () => {
    const respuesta = await editar(JSON.stringify({ nombre: "  Alumno actualizado  " }));
    assert.equal(respuesta.status, 200);
    assert.equal((await respuesta.json()).usuario.nombre, "Alumno actualizado");
    assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 0);
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT nombre FROM usuarios WHERE institucion_id = $1", [institucionB])).rows, [{ nombre: "Otro alumno" }]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Rechaza campos protegidos, nombres vacios, tipos incorrectos y JSON invalido", async () => {
    for (const contenido of [null, [], {}, { nombre: "" }, { nombre: " " }, { nombre: 5 }, { nombre: "a".repeat(201) },
      { nombre: "Alumno", roles: ["administradores"] }, { nombre: "Alumno", institucion_id: institucionB }, { nombre: "Alumno", id: sub }]) {
      assert.equal((await editar(JSON.stringify(contenido))).status, 400);
    }
    assert.equal((await editar("{invalido")).status, 400);
    assert.equal((await editar("nombre=Alumno", "text/plain")).status, 415);
    assert.equal((await editar(JSON.stringify({ nombre: "a".repeat(5000) }))).status, 413);
  });

  await t.test("Exige autenticacion y una asignacion activa en la institucion", async () => {
    const contenido = JSON.stringify({ nombre: "Nuevo nombre" });
    assert.equal((await editar(contenido, "application/json", false)).status, 401);
    institucion = institucionB;
    assert.equal((await editar(contenido)).status, 403);
    institucion = institucionA;
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await editar(contenido)).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await editar(contenido)).status, 403);
  });
});
