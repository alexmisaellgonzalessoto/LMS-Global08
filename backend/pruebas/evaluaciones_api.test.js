const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioEvaluaciones } = require("../src/servicio_evaluaciones");

test("El listado de evaluaciones respeta inscripciones y no expone preguntas ni soluciones", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql", "006_evaluaciones_preguntas.sql"]) {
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
  await datos.query("INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, abre_en, cierra_en, publicada) SELECT $1, $2, $3, 'Examen ' || n, '2026-12-20T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 hour', '2026-12-20T16:00:00.123456Z'::timestamptz + (n / 3) * interval '1 hour', true FROM generate_series(1, 55) n", [institucionA, curso, usuarios.docentes.id]);
  const borrador = (await datos.query("INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, abre_en, cierra_en) VALUES ($1, $2, $3, 'Borrador privado', '2026-12-25T10:00:00Z', '2026-12-25T11:00:00Z') RETURNING id", [institucionA, curso, usuarios.docentes.id])).rows[0].id;
  const esperadas = (await datos.query("SELECT id FROM evaluaciones WHERE publicada ORDER BY abre_en, id")).rows.map(fila => fila.id);
  const pregunta = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Pregunta confidencial', 1, 10) RETURNING id", [institucionA, esperadas[0]])).rows[0].id;
  await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Solucion confidencial', 1, true)", [institucionA, pregunta]);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.estudiantes.cognito_sub;
  let fallo = false;
  const evaluaciones = crearServicioEvaluaciones({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, evaluaciones });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (id = curso, sufijo = "") => fetch(`${base}/api/evaluaciones/cursos/${id}${sufijo}`, { headers });
  const contenidoEvaluacion = { titulo: " Nueva evaluacion ", descripcion: " Instrucciones ", abre_en: new Date(Date.now() + 86400000 * 30).toISOString(), cierra_en: new Date(Date.now() + 86400000 * 30 + 3600000).toISOString() };
  const crear = (id = curso, contenido = contenidoEvaluacion) => fetch(`${base}/api/evaluaciones/cursos/${id}`, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });

  await t.test("El estudiante pagina evaluaciones publicadas sin recibir preguntas ni respuestas", async () => {
    const primera = await consultar(curso, `?institucion=${institucionB}`);
    assert.equal(primera.status, 200);
    const a = await primera.json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.evaluaciones.length, 50);
    assert.equal(b.evaluaciones.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.evaluaciones, ...b.evaluaciones];
    assert.deepEqual(todas.map(evaluacion => evaluacion.id), esperadas);
    assert.ok(todas.every(evaluacion => evaluacion.publicada && Object.keys(evaluacion).sort().join(",") === "abre_en,cierra_en,descripcion,id,publicada,titulo"));
    assert.equal((await consultar(curso, `?despues=${borrador}`)).status, 400);
    assert.equal((await datos.query("SELECT id FROM evaluaciones")).rows.length, 0);
  });

  await t.test("Docentes asignados y responsables pueden consultar borradores", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const a = await (await consultar()).json();
      const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
      assert.equal(a.evaluaciones.length + b.evaluaciones.length, 56);
      assert.ok([...a.evaluaciones, ...b.evaluaciones].some(evaluacion => evaluacion.id === borrador));
    }
    assert.deepEqual(await (await consultar(cursoVacio)).json(), { evaluaciones: [], siguiente: null });
    assert.equal((await consultar(cursoAjeno)).status, 404);
  });

  await t.test("Docentes y responsables crean borradores vinculados a su identidad y curso", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await crear();
      assert.equal(respuesta.status, 201);
      const { evaluacion } = await respuesta.json();
      assert.equal(evaluacion.titulo, "Nueva evaluacion");
      assert.equal(evaluacion.descripcion, "Instrucciones");
      assert.equal(evaluacion.abre_en, contenidoEvaluacion.abre_en);
      assert.equal(evaluacion.cierra_en, contenidoEvaluacion.cierra_en);
      assert.equal(evaluacion.curso_id, curso);
      assert.equal(evaluacion.publicada, false);
      await datos.exec("RESET ROLE");
      assert.deepEqual((await datos.query("SELECT institucion_id, autor_id FROM evaluaciones WHERE id = $1", [evaluacion.id])).rows, [{ institucion_id: institucionA, autor_id: usuarios[rol].id }]);
      await datos.exec("SET ROLE lms_aplicacion");
    }
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.evaluaciones.length + b.evaluaciones.length, 55);
    assert.equal((await crear()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await crear(cursoVacio)).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
    assert.equal((await crear(cursoAjeno)).status, 404);
  });

  await t.test("Valida fechas reales, horarios futuros y campos permitidos", async () => {
    for (const contenido of [null, [], {}, { ...contenidoEvaluacion, titulo: " " }, { ...contenidoEvaluacion, titulo: "x".repeat(201) },
      { ...contenidoEvaluacion, descripcion: 7 }, { ...contenidoEvaluacion, abre_en: "2001-01-01T00:00:00Z" },
      { ...contenidoEvaluacion, abre_en: "2099-02-30T10:00:00Z" }, { ...contenidoEvaluacion, abre_en: "2099-12-20T10:00:00" },
      { ...contenidoEvaluacion, cierra_en: contenidoEvaluacion.abre_en }, { ...contenidoEvaluacion, cierra_en: "2001-01-01T00:00:00Z" },
      { ...contenidoEvaluacion, publicada: true }, { ...contenidoEvaluacion, institucion_id: institucionB },
      { ...contenidoEvaluacion, curso_id: cursoAjeno }, { ...contenidoEvaluacion, autor_id: usuarios.estudiantes.id }]) {
      assert.equal((await crear(curso, contenido)).status, 400);
    }
    assert.equal((await crear("invalido")).status, 400);
    assert.equal((await crear(curso, { ...contenidoEvaluacion, descripcion: "x".repeat(5000) })).status, 413);
    const url = `${base}/api/evaluaciones/cursos/${curso}`;
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{invalido" })).status, 400);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "Examen" })).status, 415);
    assert.equal((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(contenidoEvaluacion) })).status, 401);
  });

  await t.test("Convierte a UTC los horarios con zona explicita", async () => {
    const respuesta = await crear(curso, { ...contenidoEvaluacion, abre_en: "2099-12-20T10:00:00-05:00", cierra_en: "2099-12-20T11:00:00-05:00" });
    assert.equal(respuesta.status, 201);
    const { evaluacion } = await respuesta.json();
    assert.equal(evaluacion.abre_en, "2099-12-20T15:00:00.000Z");
    assert.equal(evaluacion.cierra_en, "2099-12-20T16:00:00.000Z");
  });

  await t.test("Una inscripcion ausente o un rol revocado impiden consultar el curso", async () => {
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await consultar(cursoVacio)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida identificadores, autenticacion y metodo", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "?despues=invalido")).status, 400);
    const url = `${base}/api/evaluaciones/cursos/${curso}`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "PUT", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
  });

  await t.test("Oculta errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
