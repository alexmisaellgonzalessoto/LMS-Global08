const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioCursos } = require("../src/servicio_cursos");

test("La creacion de cursos exige permisos y asigna la institucion autenticada", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const [clave, institucion, rol] of [["responsable", institucionA, "responsables_institucion"], ["admin", institucionB, "administradores"], ["docente", institucionA, "docentes"], ["alumno", institucionA, "estudiantes"]]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $3) RETURNING id, cognito_sub", [institucion, `${clave}@prueba.invalid`, clave])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuario.id, rol]);
    usuarios[clave] = { ...usuario, institucion };
  }
  await datos.exec("SET ROLE lms_aplicacion");
  let actor = usuarios.responsable;
  const cursos = crearServicioCursos({
    resolverInstitucion: async () => actor.institucion,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: actor.cognito_sub, "cognito:groups": ["administradores"] }) }, cursos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "Content-Type": "application/json", "X-Institucion-Id": institucionB };
  const crear = contenido => fetch(`${base}/api/academico/cursos?institucion=${institucionB}`, { method: "POST", headers, body: JSON.stringify(contenido) });

  await t.test("Crea un curso normalizado y lo guarda en la institucion confirmada", async () => {
    const respuesta = await crear({ codigo: " mat-01 ", nombre: " Matematica ", descripcion: " Curso inicial " });
    assert.equal(respuesta.status, 201);
    const { curso } = await respuesta.json();
    assert.equal(curso.codigo, "MAT-01");
    assert.equal(curso.nombre, "Matematica");
    assert.equal(curso.descripcion, "Curso inicial");
    assert.equal(curso.activo, true);
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT institucion_id FROM cursos WHERE id = $1", [curso.id])).rows, [{ institucion_id: institucionA }]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Rechaza duplicados y permite el mismo codigo en otra institucion", async () => {
    assert.equal((await crear({ codigo: "mat-01", nombre: "Duplicado" })).status, 409);
    actor = usuarios.admin;
    assert.equal((await crear({ codigo: "MAT-01", nombre: "Matematica B" })).status, 201);
    actor = usuarios.responsable;
    assert.equal((await crear({ codigo: "FIS-01", nombre: "Fisica" })).status, 201);
  });

  await t.test("Valida datos y rechaza campos de institucion o estado enviados por el cliente", async () => {
    for (const contenido of [null, [], {}, { codigo: "", nombre: "Curso" }, { codigo: "CON ESPACIO", nombre: "Curso" },
      { codigo: "x".repeat(65), nombre: "Curso" }, { codigo: "OTRO", nombre: " " }, { codigo: "OTRO", nombre: "x".repeat(201) },
      { codigo: "OTRO", nombre: "Curso", descripcion: 7 }, { codigo: "OTRO", nombre: "Curso", institucion_id: institucionB },
      { codigo: "OTRO", nombre: "Curso", activo: false }]) {
      assert.equal((await crear(contenido)).status, 400);
    }
    assert.equal((await fetch(`${base}/api/academico/cursos`, { method: "POST", headers, body: "{invalido" })).status, 400);
    assert.equal((await crear({ codigo: "OTRO", nombre: "Curso", descripcion: "x".repeat(4001) })).status, 400);
    assert.equal((await crear({ codigo: "OTRO", nombre: "Curso", descripcion: "x".repeat(40000) })).status, 413);
    assert.equal((await fetch(`${base}/api/academico/cursos`, { method: "POST", headers: { Authorization: "Bearer prueba", "Content-Type": "text/plain" }, body: "Curso" })).status, 415);
  });

  await t.test("No permite crear cursos a docentes ni estudiantes aunque el token indique administrador", async () => {
    for (const clave of ["docente", "alumno"]) {
      actor = usuarios[clave];
      assert.equal((await crear({ codigo: "OTRO", nombre: "Curso" })).status, 403);
    }
    actor = usuarios.responsable;
  });

  await t.test("Exige autenticacion, usuario activo e institucion activa", async () => {
    assert.equal((await fetch(`${base}/api/academico/cursos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"codigo":"OTRO","nombre":"Curso"}' })).status, 401);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [actor.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await crear({ codigo: "OTRO", nombre: "Curso" })).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await crear({ codigo: "OTRO", nombre: "Curso" })).status, 403);
  });
});
