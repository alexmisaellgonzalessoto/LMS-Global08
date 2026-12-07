const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioTareas } = require("../src/servicio_tareas");

test("La consulta de tareas respeta instituciones, inscripciones y borradores", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "013_eventos_tareas_publicadas.sql"]) {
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
  for (const [institucion, codigo] of [[institucionA, "MAT"], [institucionA, "VACIO"], [institucionB, "AJENO"]]) {
    cursos.push((await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, $2) RETURNING id", [institucion, codigo])).rows[0].id);
  }
  const [curso, cursoVacio, cursoAjeno] = cursos;
  for (const rol of ["docentes", "estudiantes"]) {
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[rol].id, rol]);
  }
  await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) SELECT $1, $2, $3, 'Tarea ' || n, '2026-12-20T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 hour', true FROM generate_series(1, 55) n", [institucionA, curso, usuarios.docentes.id]);
  const borrador = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Borrador privado', '2026-12-21T10:00:00Z') RETURNING id", [institucionA, curso, usuarios.docentes.id])).rows[0].id;
  const esperadas = (await datos.query("SELECT id FROM tareas WHERE publicada ORDER BY fecha_limite, id")).rows.map(fila => fila.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.estudiantes.cognito_sub;
  let fallo = false;
  const tareas = crearServicioTareas({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, tareas });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (id = curso, sufijo = "") => fetch(`${base}/api/tareas/cursos/${id}${sufijo}`, { headers });
  const contenidoTarea = { titulo: " Nueva tarea ", descripcion: " Instrucciones ", fecha_limite: new Date(Date.now() + 86400000 * 30).toISOString() };
  const crear = (id = curso, contenido = contenidoTarea) => fetch(`${base}/api/tareas/cursos/${id}`, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });
  let nuevaTarea;
  const editar = (contenido = contenidoTarea, idTarea = nuevaTarea, idCurso = curso) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const publicar = (idCurso = curso, idTarea = nuevaTarea, contenido = { publicada: true }) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/publicacion`, {
    method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });

  await t.test("El estudiante pagina solo tareas publicadas en orden de vencimiento", async () => {
    const primera = await consultar(curso, `?institucion=${institucionB}`);
    assert.equal(primera.status, 200);
    const a = await primera.json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.tareas.length, 50);
    assert.equal(b.tareas.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.tareas, ...b.tareas];
    assert.deepEqual(todas.map(tarea => tarea.id), esperadas);
    assert.ok(todas.every(tarea => tarea.publicada));
    assert.equal((await consultar(curso, `?despues=${borrador}`)).status, 400);
    assert.equal((await datos.query("SELECT id FROM tareas")).rows.length, 0);
  });

  await t.test("Docentes inscritos y responsables pueden ver borradores", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const a = await (await consultar()).json();
      const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
      const todas = [...a.tareas, ...b.tareas];
      assert.equal(todas.length, 56);
      assert.ok(todas.some(tarea => tarea.id === borrador));
    }
    assert.deepEqual(await (await consultar(cursoVacio)).json(), { tareas: [], siguiente: null });
  });

  await t.test("Docentes y responsables crean borradores con el autor y curso autenticados", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await crear();
      assert.equal(respuesta.status, 201);
      const { tarea } = await respuesta.json();
      nuevaTarea = tarea.id;
      assert.equal(tarea.titulo, "Nueva tarea");
      assert.equal(tarea.descripcion, "Instrucciones");
      assert.equal(tarea.fecha_limite, contenidoTarea.fecha_limite);
      assert.equal(tarea.curso_id, curso);
      assert.equal(tarea.publicada, false);
      await datos.exec("RESET ROLE");
      assert.deepEqual((await datos.query("SELECT autor_id, institucion_id FROM tareas WHERE id = $1", [tarea.id])).rows, [{ autor_id: usuarios[rol].id, institucion_id: institucionA }]);
      await datos.exec("SET ROLE lms_aplicacion");
    }
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.tareas.length + b.tareas.length, 55);
    assert.equal((await crear()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await crear(cursoVacio)).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
    assert.equal((await crear(cursoAjeno)).status, 404);
  });

  await t.test("Valida la fecha limite y rechaza campos protegidos y contenido invalido", async () => {
    for (const contenido of [null, [], {}, { ...contenidoTarea, titulo: " " }, { ...contenidoTarea, titulo: "x".repeat(201) },
      { ...contenidoTarea, descripcion: 7 }, { ...contenidoTarea, fecha_limite: "2001-01-01T00:00:00Z" },
      { ...contenidoTarea, fecha_limite: "2099-02-30T10:00:00Z" }, { ...contenidoTarea, fecha_limite: "2099-12-20T10:00:00" },
      { ...contenidoTarea, publicada: true }, { ...contenidoTarea, institucion_id: institucionB },
      { ...contenidoTarea, curso_id: cursoAjeno }, { ...contenidoTarea, autor_id: usuarios.estudiantes.id }]) {
      assert.equal((await crear(curso, contenido)).status, 400);
    }
    assert.equal((await crear("invalido")).status, 400);
    assert.equal((await crear(curso, { ...contenidoTarea, descripcion: "x".repeat(10001) })).status, 400);
    assert.equal((await crear(curso, { ...contenidoTarea, descripcion: "x".repeat(70000) })).status, 413);
    const url = `${base}/api/tareas/cursos/${curso}`;
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "Tarea" })).status, 415);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{invalido" })).status, 400);
    assert.equal((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(contenidoTarea) })).status, 401);
  });

  await t.test("Acepta la fecha limite con zona horaria explicita", async () => {
    const respuesta = await crear(curso, { ...contenidoTarea, fecha_limite: "2099-12-20T10:00:00-05:00" });
    assert.equal(respuesta.status, 201);
    assert.equal((await respuesta.json()).tarea.fecha_limite, "2099-12-20T15:00:00.000Z");
  });

  await t.test("Corrige el borrador conservando su identidad, autor e institucion", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await editar({ titulo: " Tarea corregida ", descripcion: " Nuevas instrucciones ", fecha_limite: "2099-12-20T10:00:00-05:00" });
      assert.equal(respuesta.status, 200);
      const tarea = (await respuesta.json()).tarea;
      assert.equal(tarea.id, nuevaTarea);
      assert.equal(tarea.curso_id, curso);
      assert.equal(tarea.titulo, "Tarea corregida");
      assert.equal(tarea.descripcion, "Nuevas instrucciones");
      assert.equal(tarea.fecha_limite, "2099-12-20T15:00:00.000Z");
      assert.equal(tarea.publicada, false);
    }
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT autor_id, institucion_id FROM tareas WHERE id = $1", [nuevaTarea])).rows, [{ autor_id: usuarios.responsables_institucion.id, institucion_id: institucionA }]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await editar()).status, 200);
  });

  await t.test("Valida la edicion y bloquea tareas publicadas o accesos sin permiso", async () => {
    for (const contenido of [null, [], {}, { ...contenidoTarea, titulo: " " }, { ...contenidoTarea, fecha_limite: "2000-01-01T10:00:00Z" }, { ...contenidoTarea, fecha_limite: "2099-02-30T10:00:00Z" }, { ...contenidoTarea, publicada: true }, { ...contenidoTarea, autor_id: usuarios.docentes.id }, { ...contenidoTarea, institucion_id: institucionB }]) assert.equal((await editar(contenido)).status, 400);
    assert.equal((await editar(contenidoTarea, esperadas[0])).status, 409);
    assert.equal((await editar(contenidoTarea, "invalido")).status, 400);
    assert.equal((await editar(contenidoTarea, nuevaTarea, "invalido")).status, 400);
    assert.equal((await editar(contenidoTarea, nuevaTarea, cursoAjeno)).status, 404);
    assert.equal((await editar(contenidoTarea, nuevaTarea, cursoVacio)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await editar()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await editar(contenidoTarea, nuevaTarea, cursoVacio)).status, 404);
    const url = `${base}/api/tareas/cursos/${curso}/${nuevaTarea}`;
    assert.equal((await fetch(url, { method: "PUT" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Publicar una tarea la hace visible a estudiantes y repetir la solicitud es seguro", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await publicar();
      assert.equal(respuesta.status, 200);
      assert.equal((await respuesta.json()).tarea.publicada, true);
    }
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.ok([...a.tareas, ...b.tareas].some(tarea => tarea.id === nuevaTarea));
    assert.equal((await publicar()).status, 403);
    assert.equal((await editar()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("No publica tareas vencidas y conserva el borrador", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = '2001-01-01T00:00:00Z' WHERE id = $1", [borrador]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await publicar(curso, borrador)).status, 409);
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT publicada FROM tareas WHERE id = $1", [borrador])).rows[0].publicada, false);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Valida publicacion, identificadores y pertenencia al curso", async () => {
    for (const contenido of [null, [], {}, { publicada: false }, { publicada: "true" }, { publicada: true, autor_id: usuarios.estudiantes.id }]) {
      assert.equal((await publicar(curso, nuevaTarea, contenido)).status, 400);
    }
    assert.equal((await publicar("invalido")).status, 400);
    assert.equal((await publicar(curso, "invalido")).status, 400);
    assert.equal((await publicar(cursoVacio)).status, 404);
    assert.equal((await publicar(cursoAjeno)).status, 404);
    assert.equal((await publicar(curso, "00000000-0000-4000-8000-000000000099")).status, 404);
  });

  await t.test("Exige autenticacion y PUT para publicar", async () => {
    const url = `${base}/api/tareas/cursos/${curso}/${nuevaTarea}/publicacion`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"publicada":true}' })).status, 401);
    const respuesta = await fetch(url, { headers });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "PUT");
  });

  await t.test("Rechaza cursos ajenos y accesos sin inscripcion o sin el rol requerido", async () => {
    assert.equal((await consultar(cursoAjeno)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await consultar(cursoVacio)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await publicar()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await publicar()).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida autenticacion, metodos y parametros", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "?despues=invalido")).status, 400);
    const url = `${base}/api/tareas/cursos/${curso}`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "PUT", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await publicar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await publicar()).status, 403);
    assert.equal((await editar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await publicar()).status, 403);
    assert.equal((await editar()).status, 403);
  });

  await t.test("Oculta los errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const edicion = await editar();
    assert.equal(edicion.status, 503);
    assert.ok(!(await edicion.text()).includes("detalle privado"));
  });
});
