const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("El rol de aplicacion tiene permisos limitados y respeta el aislamiento", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucion = "00000000-0000-4000-8000-000000000001";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A')", [institucion]);
  const atributos = (await datos.query("SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = 'lms_aplicacion'")).rows[0];
  assert.ok(Object.values(atributos).every(valor => valor === false));
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no puede leer instituciones", async () => {
    assert.equal((await datos.query("SELECT id FROM instituciones")).rows.length, 0);
  });

  await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
  await t.test("Puede gestionar usuarios y sus roles dentro de la institucion", async () => {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@a.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucion, usuario]);
    assert.equal((await datos.query("UPDATE usuarios SET nombre = 'Docente actualizado' WHERE id = $1 RETURNING nombre", [usuario])).rows[0].nombre, "Docente actualizado");
    await datos.query("DELETE FROM usuarios WHERE id = $1", [usuario]);
    assert.equal((await datos.query("SELECT * FROM usuarios_roles")).rows.length, 0);
  });

  await t.test("No puede modificar instituciones ni eliminar tablas", async () => {
    await assert.rejects(datos.query("UPDATE instituciones SET activa = false"), error => error.code === "42501");
    await assert.rejects(datos.query("DROP TABLE usuarios_roles"), error => error.code === "42501");
    await assert.rejects(datos.query("TRUNCATE usuarios CASCADE"), error => error.code === "42501");
  });

  await t.test("No puede desactivar el aislamiento ni crear roles", async () => {
    await assert.rejects(datos.query("ALTER TABLE usuarios DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
    await assert.rejects(datos.query("CREATE ROLE intruso"), error => error.code === "42501");
    await assert.rejects(datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES (gen_random_uuid(), gen_random_uuid(), 'otro@b.invalid', 'Otro')"), error => error.code === "42501");
  });
});
