const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("El esquema protege los usuarios y roles de cada institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const migracion = await fs.readFile(path.join(__dirname, "../migraciones/001_instituciones_usuarios.sql"), "utf8");
  await datos.exec(migracion);

  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  const usuarioA = "00000000-0000-4000-8000-000000000011";
  const usuarioB = "00000000-0000-4000-8000-000000000012";

  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  await datos.query("INSERT INTO usuarios (institucion_id, id, cognito_sub, correo, nombre) VALUES ($1, $2, $2, 'docente@a.invalid', 'Docente A'), ($3, $4, $4, 'docente@b.invalid', 'Docente B')", [institucionA, usuarioA, institucionB, usuarioB]);
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes'), ($3, $4, 'estudiantes')", [institucionA, usuarioA, institucionB, usuarioB]);
  await datos.exec("CREATE ROLE aplicacion_pruebas NOSUPERUSER NOBYPASSRLS; GRANT USAGE ON SCHEMA public TO aplicacion_pruebas; GRANT SELECT, INSERT, UPDATE, DELETE ON instituciones, usuarios, usuarios_roles TO aplicacion_pruebas; SET ROLE aplicacion_pruebas;");

  await t.test("Sin contexto de institucion no se devuelve ningun dato", async () => {
    for (const tabla of ["instituciones", "usuarios", "usuarios_roles"]) {
      assert.equal((await datos.query(`SELECT * FROM ${tabla}`)).rows.length, 0);
    }
  });

  await t.test("Cada institucion solo puede consultar sus usuarios y roles", async () => {
    for (const [institucion, usuario] of [[institucionA, usuarioA], [institucionB, usuarioB]]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      assert.deepEqual((await datos.query("SELECT id FROM usuarios")).rows, [{ id: usuario }]);
      assert.deepEqual((await datos.query("SELECT usuario_id FROM usuarios_roles")).rows, [{ usuario_id: usuario }]);
      assert.deepEqual((await datos.query("SELECT id FROM instituciones")).rows, [{ id: institucion }]);
    }
  });

  await t.test("No permite insertar un usuario en otra institucion", async () => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
    await assert.rejects(datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'otro@b.invalid', 'Otro usuario')", [institucionB]), error => error.code === "42501");
  });

  await t.test("No permite modificar usuarios de otra institucion", async () => {
    const resultado = await datos.query("UPDATE usuarios SET nombre = 'Alterado' WHERE id = $1 RETURNING id", [usuarioB]);
    assert.equal(resultado.rows.length, 0);
  });

  await t.test("Impide asignar el usuario de otra institucion mediante una relacion cruzada", async () => {
    await assert.rejects(datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucionA, usuarioB]), error => error.code === "23503");
  });

  await t.test("El contexto de una transaccion no se conserva para la siguiente", async () => {
    await datos.query("SELECT set_config('app.institucion_id', '', false)");
    await datos.exec("BEGIN");
    await datos.query("SELECT set_config('app.institucion_id', $1, true)", [institucionA]);
    assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 1);
    await datos.exec("COMMIT");
    assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 0);
  });
});
