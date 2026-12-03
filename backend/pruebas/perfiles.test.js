const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { obtenerPerfil } = require("../src/perfiles");

test("Consulta perfiles con el rol limitado y el contexto de institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  const usuario = "00000000-0000-4000-8000-000000000011";
  const sub = "00000000-0000-4000-8000-000000000021";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  await datos.query("INSERT INTO usuarios (institucion_id, id, cognito_sub, correo, nombre) VALUES ($1, $2, $3, 'docente@a.invalid', 'Docente A')", [institucionA, usuario, sub]);
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes'), ($1, $2, 'responsables_institucion')", [institucionA, usuario]);
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({
    query: (sql, parametros) => datos.query(sql, parametros),
    release: () => {}
  }) };

  await t.test("Devuelve el perfil y los roles registrados", async () => {
    assert.deepEqual(await obtenerPerfil(pool, institucionA, sub), {
      id: usuario, institucion_id: institucionA, correo: "docente@a.invalid",
      nombre: "Docente A", roles: ["docentes", "responsables_institucion"]
    });
  });

  await t.test("No devuelve usuarios de otra institucion ni usuarios inexistentes", async () => {
    assert.equal(await obtenerPerfil(pool, institucionB, sub), null);
    assert.equal(await obtenerPerfil(pool, institucionA, usuario), null);
    assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 0);
  });

  await t.test("No asigna roles cuando el usuario no tiene ninguno", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles");
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual((await obtenerPerfil(pool, institucionA, sub)).roles, []);
  });

  await t.test("Rechaza usuarios e instituciones desactivados", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false");
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal(await obtenerPerfil(pool, institucionA, sub), null);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = true");
    await datos.query("UPDATE instituciones SET activa = false");
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal(await obtenerPerfil(pool, institucionA, sub), null);
  });
});

test("Rechaza identidades invalidas antes de consultar PostgreSQL", async () => {
  const pool = { connect: () => { throw new Error("No debe conectarse"); } };
  for (const sub of [undefined, "", "usuario", "' OR true --"]) {
    await assert.rejects(obtenerPerfil(pool, "00000000-0000-4000-8000-000000000001", sub), /UUID valido/);
  }
});
