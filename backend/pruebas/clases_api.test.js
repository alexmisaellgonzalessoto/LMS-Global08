const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioCursos } = require("../src/servicio_cursos");

test("Las clases se consultan con permisos y paginacion cronologica por curso", async (t) => {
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
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${rol}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuario.id, rol]);
    usuarios[rol] = usuario;
  }
  const cursos = [];
  for (const [institucion, codigo] of [[institucionA, "MAT"], [institucionA, "FIS"], [institucionB, "AJENO"]]) {
    cursos.push((await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, $2) RETURNING id", [institucion, codigo])).rows[0].id);
  }
  const [curso, otroCurso, cursoAjeno] = cursos;
  for (const rol of ["docentes", "estudiantes"]) {
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[rol].id, rol]);
  }
  await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) SELECT $1, $2, 'Clase ' || n, '2026-12-10T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 hour', '2026-12-10T16:00:00.123456Z'::timestamptz + (n / 3) * interval '1 hour' FROM generate_series(1, 55) n", [institucionA, curso]);
  const claseAjena = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Otra clase', now(), now() + interval '1 hour') RETURNING id", [institucionB, cursoAjeno])).rows[0].id;
  const esperadas = (await datos.query("SELECT id FROM clases WHERE institucion_id = $1 AND curso_id = $2 ORDER BY inicio, id", [institucionA, curso])).rows.map(clase => clase.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.responsables_institucion.cognito_sub;
  let fallo = false;
  const servicio = crearServicioCursos({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, cursos: servicio });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (id = curso, sufijo = "") => fetch(`${base}/api/academico/cursos/${id}/clases${sufijo}`, { headers });
  const horario = { titulo: " Nueva clase ", descripcion: " Tema inicial ", inicio: "2026-12-20T10:00:00-05:00", fin: "2026-12-20T11:00:00-05:00" };
  const crear = (id = curso, contenido = horario) => fetch(`${base}/api/academico/cursos/${id}/clases`, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });
  let claseEditable;
  const editar = (idCurso = curso, idClase = claseEditable, contenido = horario) => fetch(`${base}/api/academico/cursos/${idCurso}/clases/${idClase}`, {
    method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });

  await t.test("Pagina cronologicamente sin repetir clases con el mismo horario", async () => {
    const respuesta = await consultar(curso, `?institucion=${institucionB}`);
    assert.equal(respuesta.status, 200);
    const primera = await respuesta.json();
    assert.equal(primera.clases.length, 50);
    const segunda = await (await consultar(curso, `?despues=${primera.siguiente}`)).json();
    assert.equal(segunda.clases.length, 5);
    assert.equal(segunda.siguiente, null);
    assert.deepEqual([...primera.clases, ...segunda.clases].map(clase => clase.id), esperadas);
    assert.equal((await datos.query("SELECT id FROM clases")).rows.length, 0);
  });

  await t.test("Responsables y docentes inscritos crean clases con horario convertido a UTC", async () => {
    for (const rol of ["responsables_institucion", "docentes"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await crear();
      assert.equal(respuesta.status, 201);
      const { clase } = await respuesta.json();
      claseEditable = clase.id;
      assert.equal(clase.curso_id, curso);
      assert.equal(clase.titulo, "Nueva clase");
      assert.equal(clase.descripcion, "Tema inicial");
      assert.equal(clase.inicio, "2026-12-20T15:00:00.000Z");
      assert.equal(clase.fin, "2026-12-20T16:00:00.000Z");
    }
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await crear(otroCurso)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await crear()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
    assert.equal((await crear(cursoAjeno)).status, 404);
  });

  await t.test("Edita titulo, descripcion y horario conservando la clase y su curso", async () => {
    for (const rol of ["responsables_institucion", "docentes"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await editar(curso, claseEditable, { ...horario, titulo: " Clase reprogramada ", inicio: "2026-12-22T12:00:00-05:00", fin: "2026-12-22T13:00:00-05:00" });
      assert.equal(respuesta.status, 200);
      const { clase } = await respuesta.json();
      assert.equal(clase.id, claseEditable);
      assert.equal(clase.curso_id, curso);
      assert.equal(clase.titulo, "Clase reprogramada");
      assert.equal(clase.inicio, "2026-12-22T17:00:00.000Z");
      assert.equal(clase.fin, "2026-12-22T18:00:00.000Z");
    }
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("No edita clases de otros cursos o instituciones ni acepta identificadores invalidos", async () => {
    assert.equal((await editar(curso, claseAjena)).status, 404);
    assert.equal((await editar(cursoAjeno, claseAjena)).status, 404);
    assert.equal((await editar(otroCurso, claseEditable)).status, 404);
    assert.equal((await editar(curso, "00000000-0000-4000-8000-000000000099")).status, 404);
    assert.equal((await editar("invalido", claseEditable)).status, 400);
    assert.equal((await editar(curso, "invalido")).status, 400);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await editar()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Una edicion invalida conserva los datos guardados y exige el metodo autorizado", async () => {
    for (const contenido of [{ ...horario, fin: horario.inicio }, { ...horario, inicio: "2026-02-30T10:00:00Z" },
      { ...horario, curso_id: otroCurso }, { ...horario, institucion_id: institucionB }, { ...horario, titulo: " " }]) {
      assert.equal((await editar(curso, claseEditable, contenido)).status, 400);
    }
    await datos.exec("RESET ROLE");
    const guardada = (await datos.query("SELECT titulo, curso_id FROM clases WHERE id = $1", [claseEditable])).rows[0];
    assert.deepEqual(guardada, { titulo: "Clase reprogramada", curso_id: curso });
    await datos.exec("SET ROLE lms_aplicacion");
    const url = `${base}/api/academico/cursos/${curso}/clases/${claseEditable}`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(horario) })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
  });

  await t.test("Valida contenido, fechas reales, zona horaria y orden del horario", async () => {
    for (const contenido of [null, [], {}, { ...horario, titulo: " " }, { ...horario, titulo: "x".repeat(201) },
      { ...horario, descripcion: 7 }, { ...horario, institucion_id: institucionB }, { ...horario, curso_id: otroCurso },
      { ...horario, inicio: "2026-02-30T10:00:00Z" }, { ...horario, inicio: "2026-12-20T10:00:00" },
      { ...horario, inicio: "2026-12-20T24:00:00Z" }, { ...horario, inicio: "2026-12-20T10:00:00+14:30" },
      { ...horario, inicio: "2026-12-20T10:00:00-05:00", fin: "2026-12-20T15:00:00Z" },
      { ...horario, fin: "2026-12-20T14:00:00Z" }]) {
      assert.equal((await crear(curso, contenido)).status, 400);
    }
    assert.equal((await crear("invalido")).status, 400);
    assert.equal((await crear(curso, { ...horario, descripcion: "x".repeat(4001) })).status, 400);
    assert.equal((await crear(curso, { ...horario, descripcion: "x".repeat(40000) })).status, 413);
    const url = `${base}/api/academico/cursos/${curso}/clases`;
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{invalido" })).status, 400);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "Clase" })).status, 415);
    assert.equal((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(horario) })).status, 401);
    const valida = await crear(curso, { ...horario, inicio: "2028-02-29T10:00:00Z", fin: "2028-02-29T10:30:00Z" });
    assert.equal(valida.status, 201);
  });

  await t.test("Docentes y estudiantes necesitan una inscripcion vigente en el curso", async () => {
    for (const rol of ["docentes", "estudiantes"]) {
      identidad = usuarios[rol].cognito_sub;
      assert.equal((await consultar()).status, 200);
      assert.equal((await consultar(otroCurso)).status, 404);
    }
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Oculta cursos ajenos y devuelve un listado vacio para un curso autorizado sin clases", async () => {
    assert.equal((await consultar(cursoAjeno)).status, 404);
    assert.equal((await consultar("00000000-0000-4000-8000-000000000099")).status, 404);
    assert.deepEqual(await (await consultar(otroCurso)).json(), { clases: [], siguiente: null });
    assert.equal((await consultar(curso, `?despues=${claseAjena}`)).status, 400);
  });

  await t.test("Valida autenticacion, metodo e identificadores", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "?despues=invalido")).status, 400);
    assert.equal((await fetch(`${base}/api/academico/cursos/${curso}/clases`)).status, 401);
    const respuesta = await fetch(`${base}/api/academico/cursos/${curso}/clases`, { method: "PUT", headers });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "GET, POST");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await editar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await editar()).status, 403);
  });

  await t.test("Los errores internos no aparecen en la respuesta", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
