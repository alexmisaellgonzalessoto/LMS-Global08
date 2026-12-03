const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioCursos } = require("../src/servicio_cursos");

test("La API de cursos respeta institucion, inscripciones, roles y paginacion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const rol of ["responsables_institucion", "docentes", "estudiantes"]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $3) RETURNING id, cognito_sub", [institucionA, `${rol}@a.invalid`, rol])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuario.id, rol]);
    usuarios[rol] = usuario;
  }
  await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) SELECT $1, 'CUR-' || n, 'Curso ' || n FROM generate_series(1, 55) n", [institucionA]);
  await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre, activo) VALUES ($1, 'INACTIVO', 'Curso inactivo', false), ($2, 'AJENO', 'Curso ajeno', true)", [institucionA, institucionB]);
  const curso = (await datos.query("SELECT id FROM cursos WHERE institucion_id = $1 AND activo ORDER BY id LIMIT 1", [institucionA])).rows[0].id;
  for (const rol of ["docentes", "estudiantes"]) {
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[rol].id, rol]);
  }
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.responsables_institucion.cognito_sub;
  let fallo = false;
  const cursos = crearServicioCursos({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, cursos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (sufijo = "") => fetch(`${base}/api/academico/cursos${sufijo}`, { headers });

  await t.test("El responsable pagina los cursos activos de su institucion", async () => {
    const primera = await consultar(`?institucion=${institucionB}`);
    assert.equal(primera.status, 200);
    const a = await primera.json();
    assert.equal(a.cursos.length, 50);
    const b = await (await consultar(`?despues=${a.siguiente}`)).json();
    assert.equal(b.cursos.length, 5);
    assert.equal(b.siguiente, null);
    const todos = [...a.cursos, ...b.cursos];
    assert.equal(new Set(todos.map(curso => curso.id)).size, 55);
    assert.ok(todos.every(curso => curso.codigo.startsWith("CUR-")));
    assert.equal((await datos.query("SELECT id FROM cursos")).rows.length, 0);
  });

  await t.test("Docentes y estudiantes solo ven sus cursos inscritos", async () => {
    for (const rol of ["docentes", "estudiantes"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await consultar();
      assert.equal(respuesta.status, 200);
      const pagina = await respuesta.json();
      assert.deepEqual(pagina.cursos.map(curso => curso.id), [curso]);
      assert.equal(pagina.siguiente, null);
    }
  });

  await t.test("Una inscripcion sin el rol vigente no concede acceso al curso", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual((await (await consultar()).json()).cursos, []);
  });

  await t.test("Rechaza usuarios sin roles, usuarios inactivos e instituciones inactivas", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [usuarios.responsables_institucion.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
  });

  await t.test("Valida cursores, autenticacion y metodos HTTP", async () => {
    assert.equal((await consultar("?despues=invalido")).status, 400);
    assert.equal((await fetch(`${base}/api/academico/cursos`)).status, 401);
    const respuesta = await fetch(`${base}/api/academico/cursos`, { method: "PUT", headers });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "GET, POST");
  });

  await t.test("Oculta errores internos cuando falla la consulta de la institucion", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
