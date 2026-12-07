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
  let fallarOpciones = false;
  let fallarEliminacion = false;
  let opcionesInsertadas = 0;
  const evaluaciones = crearServicioEvaluaciones({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => {
      if (fallarEliminacion && sql.startsWith("DELETE FROM preguntas_evaluacion")) throw new Error("detalle privado de eliminacion");
      if (fallarOpciones && sql.startsWith("INSERT INTO opciones_pregunta") && ++opcionesInsertadas === 2) throw new Error("detalle privado de opciones");
      return datos.query(sql, parametros);
    }, release: () => {} }), end: async () => {} })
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
  const listarPreguntas = (idEvaluacion = borrador, idCurso = curso, sufijo = "") => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}/preguntas${sufijo}`, { headers });
  let preguntaEditable;
  let evaluacionNueva;
  let evaluacionSinPreguntas;
  const contenidoPregunta = { enunciado: " Cuanto es dos mas dos ", orden: 1, puntaje: 10, opciones: [{ texto: " Cuatro ", correcta: true }, { texto: "Cinco", correcta: false }] };
  const agregar = (contenido = contenidoPregunta, idCurso = curso, idEvaluacion = evaluacionNueva) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}/preguntas`, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });
  const editar = (contenido = contenidoPregunta, idPregunta = preguntaEditable, idEvaluacion = evaluacionNueva, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}/preguntas/${idPregunta}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const eliminar = (idPregunta = preguntaEditable, idEvaluacion = evaluacionNueva, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}/preguntas/${idPregunta}`, { method: "DELETE", headers });
  const editarDatos = (contenido = contenidoEvaluacion, idEvaluacion = evaluacionNueva, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const publicar = (contenido = { publicada: true }, idCurso = curso, idEvaluacion = evaluacionNueva) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${idEvaluacion}/publicacion`, {
    method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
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

  await t.test("El docente revisa preguntas y soluciones del borrador con paginacion", async () => {
    await datos.exec("RESET ROLE");
    const preguntas = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) SELECT $1, $2, 'Pregunta ' || n, n, 5.5 FROM generate_series(1, 55) n RETURNING id", [institucionA, borrador])).rows;
    for (const fila of preguntas) await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Correcta', 1, true), ($1, $2, 'Distractor', 2, false)", [institucionA, fila.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await listarPreguntas();
      assert.equal(respuesta.status, 200);
      const a = await respuesta.json();
      const b = await (await listarPreguntas(borrador, curso, `?despues=${a.siguiente}`)).json();
      assert.equal(a.preguntas.length, 50);
      assert.equal(b.preguntas.length, 5);
      assert.equal(b.siguiente, null);
      const todas = [...a.preguntas, ...b.preguntas];
      assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
      assert.deepEqual(todas.map(fila => fila.orden), Array.from({ length: 55 }, (_, indice) => indice + 1));
      for (const fila of todas) {
        assert.equal(fila.puntaje, 5.5);
        assert.deepEqual(Object.keys(fila).sort(), ["enunciado", "id", "opciones", "orden", "puntaje"]);
        assert.deepEqual(fila.opciones.map(opcion => opcion.correcta), [true, false]);
        assert.deepEqual(fila.opciones.map(opcion => opcion.orden), [1, 2]);
        for (const opcion of fila.opciones) assert.deepEqual(Object.keys(opcion).sort(), ["correcta", "id", "orden", "texto"]);
      }
    }
    const publicada = await (await listarPreguntas(esperadas[0])).json();
    assert.equal(publicada.preguntas[0].opciones[0].correcta, true);
    assert.deepEqual(await (await listarPreguntas(esperadas[1])).json(), { preguntas: [], siguiente: null });
  });

  await t.test("La revision del cuestionario rechaza estudiantes, cursos ajenos y cursores invalidos", async () => {
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await listarPreguntas()).status, 403);
    assert.equal((await listarPreguntas(esperadas[0])).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await listarPreguntas(borrador, cursoVacio)).status, 404);
    assert.equal((await listarPreguntas(borrador, cursoAjeno)).status, 404);
    assert.equal((await listarPreguntas(borrador, curso, `?despues=${pregunta}`)).status, 400);
    assert.equal((await listarPreguntas(borrador, curso, "?despues=invalido")).status, 400);
    assert.equal((await listarPreguntas("invalido")).status, 400);
    assert.equal((await listarPreguntas(borrador, "invalido")).status, 400);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${borrador}/preguntas`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "DELETE", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Docentes y responsables crean borradores vinculados a su identidad y curso", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await crear();
      assert.equal(respuesta.status, 201);
      const { evaluacion } = await respuesta.json();
      evaluacionNueva = evaluacion.id;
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
    assert.equal((await crear(curso, { ...contenidoEvaluacion, descripcion: "x".repeat(4001) })).status, 400);
    assert.equal((await crear(curso, { ...contenidoEvaluacion, descripcion: "x".repeat(40000) })).status, 413);
    const url = `${base}/api/evaluaciones/cursos/${curso}`;
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{invalido" })).status, 400);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "Examen" })).status, 415);
    assert.equal((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(contenidoEvaluacion) })).status, 401);
  });

  await t.test("Convierte a UTC los horarios con zona explicita", async () => {
    const respuesta = await crear(curso, { ...contenidoEvaluacion, abre_en: "2099-12-20T10:00:00-05:00", cierra_en: "2099-12-20T11:00:00-05:00" });
    assert.equal(respuesta.status, 201);
    const { evaluacion } = await respuesta.json();
    evaluacionSinPreguntas = evaluacion.id;
    assert.equal(evaluacion.abre_en, "2099-12-20T15:00:00.000Z");
    assert.equal(evaluacion.cierra_en, "2099-12-20T16:00:00.000Z");
  });

  await t.test("Docentes y responsables agregan preguntas con opciones y una unica respuesta correcta", async () => {
    for (const [rol, orden] of [["docentes", 1], ["responsables_institucion", 2]]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await agregar({ ...contenidoPregunta, orden });
      assert.equal(respuesta.status, 201);
      const { pregunta } = await respuesta.json();
      assert.equal(pregunta.enunciado, "Cuanto es dos mas dos");
      assert.equal(pregunta.puntaje, 10);
      assert.equal(pregunta.orden, orden);
      assert.deepEqual(pregunta.opciones.map(opcion => ({ texto: opcion.texto, orden: opcion.orden, correcta: opcion.correcta })), [
        { texto: "Cuatro", orden: 1, correcta: true }, { texto: "Cinco", orden: 2, correcta: false }
      ]);
    }
    assert.equal((await agregar()).status, 409);
  });

  await t.test("Edita el borrador completo y revierte todos los cambios si falla una opcion", async () => {
    const antes = (await (await listarPreguntas(evaluacionNueva)).json()).preguntas;
    preguntaEditable = antes[0].id;
    const contenido = { enunciado: " Pregunta corregida ", orden: 1, puntaje: 12.5, opciones: [{ texto: "Primera", correcta: false }, { texto: " Segunda ", correcta: true }, { texto: "Tercera", correcta: false }] };
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await editar(contenido);
      assert.equal(respuesta.status, 200);
      const modificada = (await respuesta.json()).pregunta;
      assert.equal(modificada.id, preguntaEditable);
      assert.equal(modificada.enunciado, "Pregunta corregida");
      assert.equal(modificada.puntaje, 12.5);
      assert.deepEqual(modificada.opciones.map(opcion => opcion.correcta), [false, true, false]);
      assert.deepEqual(modificada.opciones.map(opcion => opcion.texto), ["Primera", "Segunda", "Tercera"]);
    }
    const estable = await (await listarPreguntas(evaluacionNueva)).json();
    assert.equal((await editar({ ...contenido, orden: 2 })).status, 409);
    assert.deepEqual(await (await listarPreguntas(evaluacionNueva)).json(), estable);
    fallarOpciones = true;
    opcionesInsertadas = 0;
    assert.equal((await editar({ ...contenido, enunciado: "No debe guardarse" })).status, 503);
    fallarOpciones = false;
    assert.deepEqual(await (await listarPreguntas(evaluacionNueva)).json(), estable);
    assert.equal((await editar(contenidoPregunta)).status, 200);
  });

  await t.test("Elimina preguntas del borrador con sus opciones y revierte un fallo intermedio", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const creada = (await (await agregar({ ...contenidoPregunta, orden: 3 })).json()).pregunta;
      const antes = await (await listarPreguntas(evaluacionNueva)).json();
      fallarEliminacion = true;
      const fallo = await eliminar(creada.id);
      assert.equal(fallo.status, 503);
      assert.ok(!(await fallo.text()).includes("detalle privado"));
      fallarEliminacion = false;
      assert.deepEqual(await (await listarPreguntas(evaluacionNueva)).json(), antes);
      const respuesta = await eliminar(creada.id);
      assert.equal(respuesta.status, 200);
      assert.deepEqual(await respuesta.json(), { pregunta: { id: creada.id } });
      assert.equal((await eliminar(creada.id)).status, 404);
      assert.equal((await (await listarPreguntas(evaluacionNueva)).json()).preguntas.length, 2);
      await datos.exec("RESET ROLE");
      assert.equal((await datos.query("SELECT id FROM opciones_pregunta WHERE pregunta_id = $1", [creada.id])).rows.length, 0);
      await datos.exec("SET ROLE lms_aplicacion");
    }
  });

  await t.test("La eliminacion rechaza identificadores ajenos y usuarios sin permiso", async () => {
    assert.equal((await eliminar("invalido")).status, 400);
    assert.equal((await eliminar(preguntaEditable, "invalido")).status, 400);
    assert.equal((await eliminar(preguntaEditable, evaluacionNueva, "invalido")).status, 400);
    assert.equal((await eliminar(pregunta)).status, 404);
    assert.equal((await eliminar(preguntaEditable, evaluacionNueva, cursoAjeno)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await eliminar()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await eliminar(preguntaEditable, evaluacionNueva, cursoVacio)).status, 404);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluacionNueva}/preguntas/${preguntaEditable}`;
    assert.equal((await fetch(url, { method: "DELETE" })).status, 401);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("La edicion valida contenido, identidad y pertenencia de la pregunta", async () => {
    for (const contenido of [null, [], {}, { ...contenidoPregunta, puntaje: 0 }, { ...contenidoPregunta, institucion_id: institucionB }, { ...contenidoPregunta, opciones: [{ texto: "A", correcta: true }, { texto: "B", correcta: true }] }]) assert.equal((await editar(contenido)).status, 400);
    assert.equal((await editar(contenidoPregunta, "invalido")).status, 400);
    assert.equal((await editar(contenidoPregunta, pregunta)).status, 404);
    assert.equal((await editar(contenidoPregunta, preguntaEditable, evaluacionNueva, cursoAjeno)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await editar()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await editar(contenidoPregunta, preguntaEditable, evaluacionNueva, cursoVacio)).status, 404);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluacionNueva}/preguntas/${preguntaEditable}`;
    assert.equal((await fetch(url, { method: "PUT" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT, DELETE");
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Edita titulo, instrucciones y horario conservando el autor y las preguntas", async () => {
    const preguntasAntes = await (await listarPreguntas(evaluacionNueva)).json();
    const cambios = { titulo: " Evaluacion corregida ", descripcion: " Nuevas instrucciones ", abre_en: "2099-12-20T10:00:00-05:00", cierra_en: "2099-12-20T11:00:00-05:00" };
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await editarDatos(cambios);
      assert.equal(respuesta.status, 200);
      const dato = (await respuesta.json()).evaluacion;
      assert.equal(dato.id, evaluacionNueva);
      assert.equal(dato.curso_id, curso);
      assert.equal(dato.titulo, "Evaluacion corregida");
      assert.equal(dato.descripcion, "Nuevas instrucciones");
      assert.equal(dato.abre_en, "2099-12-20T15:00:00.000Z");
      assert.equal(dato.cierra_en, "2099-12-20T16:00:00.000Z");
      assert.equal(dato.publicada, false);
    }
    assert.deepEqual(await (await listarPreguntas(evaluacionNueva)).json(), preguntasAntes);
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT autor_id, institucion_id FROM evaluaciones WHERE id = $1", [evaluacionNueva])).rows, [{ autor_id: usuarios.responsables_institucion.id, institucion_id: institucionA }]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await editarDatos()).status, 200);
  });

  await t.test("La edicion del borrador rechaza horarios invalidos, campos protegidos y accesos ajenos", async () => {
    for (const contenido of [null, [], {}, { ...contenidoEvaluacion, titulo: " " }, { ...contenidoEvaluacion, autor_id: usuarios.docentes.id }, { ...contenidoEvaluacion, publicada: true }, { ...contenidoEvaluacion, abre_en: "2026-02-30T10:00:00Z" }, { ...contenidoEvaluacion, abre_en: "2000-01-01T10:00:00Z" }, { ...contenidoEvaluacion, cierra_en: contenidoEvaluacion.abre_en }]) assert.equal((await editarDatos(contenido)).status, 400);
    assert.equal((await editarDatos(contenidoEvaluacion, "invalido")).status, 400);
    assert.equal((await editarDatos(contenidoEvaluacion, evaluacionNueva, "invalido")).status, 400);
    assert.equal((await editarDatos(contenidoEvaluacion, evaluacionNueva, cursoAjeno)).status, 404);
    assert.equal((await editarDatos(contenidoEvaluacion, evaluacionNueva, cursoVacio)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await editarDatos()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await editarDatos(contenidoEvaluacion, evaluacionNueva, cursoVacio)).status, 404);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluacionNueva}`;
    assert.equal((await fetch(url, { method: "PUT" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida preguntas, opciones, permisos e identificadores", async () => {
    for (const contenido of [null, [], {}, { ...contenidoPregunta, enunciado: " " }, { ...contenidoPregunta, orden: 0 },
      { ...contenidoPregunta, puntaje: -1 }, { ...contenidoPregunta, puntaje: 1.234 }, { ...contenidoPregunta, institucion_id: institucionB },
      { ...contenidoPregunta, opciones: [] }, { ...contenidoPregunta, opciones: [{ texto: "Una", correcta: true }] },
      { ...contenidoPregunta, opciones: [{ texto: "Una", correcta: false }, { texto: "Otra", correcta: false }] },
      { ...contenidoPregunta, opciones: [{ texto: "Una", correcta: true }, { texto: "Otra", correcta: true }] },
      { ...contenidoPregunta, opciones: [{ texto: "Una", correcta: true }, { texto: " una ", correcta: false }] }]) {
      assert.equal((await agregar(contenido)).status, 400);
    }
    assert.equal((await agregar(contenidoPregunta, "invalido")).status, 400);
    assert.equal((await agregar(contenidoPregunta, curso, "invalido")).status, 400);
    assert.equal((await agregar(contenidoPregunta, cursoAjeno)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await agregar()).status, 403);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await agregar(contenidoPregunta, cursoVacio)).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluacionNueva}/preguntas`;
    assert.equal((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(contenidoPregunta) })).status, 401);
    const metodo = await fetch(url, { method: "DELETE", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
  });

  await t.test("Un fallo al guardar opciones revierte toda la pregunta", async () => {
    fallarOpciones = true;
    opcionesInsertadas = 0;
    const respuesta = await agregar({ ...contenidoPregunta, orden: 3 });
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const cuestionario = await listarPreguntas(evaluacionNueva);
    assert.equal(cuestionario.status, 200);
    assert.equal((await cuestionario.json()).preguntas.length, 2);
    fallarOpciones = false;
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT id FROM preguntas_evaluacion WHERE evaluacion_id = $1", [evaluacionNueva])).rows.length, 2);
    assert.equal((await datos.query("SELECT o.id FROM opciones_pregunta o JOIN preguntas_evaluacion p ON p.institucion_id = o.institucion_id AND p.id = o.pregunta_id WHERE p.evaluacion_id = $1", [evaluacionNueva])).rows.length, 4);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("No publica evaluaciones sin preguntas o con opciones incompletas", async () => {
    assert.equal((await publicar({ publicada: true }, curso, evaluacionSinPreguntas)).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE opciones_pregunta SET correcta = false WHERE pregunta_id IN (SELECT id FROM preguntas_evaluacion WHERE evaluacion_id = $1)", [evaluacionNueva]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await publicar()).status, 409);
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT publicada FROM evaluaciones WHERE id = $1", [evaluacionNueva])).rows[0].publicada, false);
    await datos.query("UPDATE opciones_pregunta SET correcta = true WHERE orden = 1 AND pregunta_id IN (SELECT id FROM preguntas_evaluacion WHERE evaluacion_id = $1)", [evaluacionNueva]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Publica una evaluacion completa y repetir la solicitud no la modifica", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await publicar();
      assert.equal(respuesta.status, 200);
      const { evaluacion } = await respuesta.json();
      assert.equal(evaluacion.id, evaluacionNueva);
      assert.equal(evaluacion.publicada, true);
      assert.ok(!Object.hasOwn(evaluacion, "preguntas"));
    }
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.ok([...a.evaluaciones, ...b.evaluaciones].some(evaluacion => evaluacion.id === evaluacionNueva));
    assert.equal((await publicar()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
    assert.equal((await agregar({ ...contenidoPregunta, orden: 3 })).status, 409);
    assert.equal((await editar()).status, 409);
    assert.equal((await eliminar()).status, 409);
    assert.equal((await editarDatos()).status, 409);
  });

  await t.test("Valida publicacion, referencias y apertura futura", async () => {
    for (const contenido of [null, [], {}, { publicada: false }, { publicada: "true" }, { publicada: true, institucion_id: institucionB }]) {
      assert.equal((await publicar(contenido)).status, 400);
    }
    assert.equal((await publicar({ publicada: true }, "invalido")).status, 400);
    assert.equal((await publicar({ publicada: true }, curso, "invalido")).status, 400);
    assert.equal((await publicar({ publicada: true }, cursoAjeno)).status, 404);
    assert.equal((await publicar({ publicada: true }, cursoVacio)).status, 404);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluacionNueva}/publicacion`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"publicada":true}' })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
    const respuesta = await agregar(contenidoPregunta, curso, evaluacionSinPreguntas);
    assert.equal(respuesta.status, 201);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluacionSinPreguntas]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await publicar({ publicada: true }, curso, evaluacionSinPreguntas)).status, 409);
  });

  await t.test("No modifica preguntas de evaluaciones publicadas o cuya apertura ya paso", async () => {
    assert.equal((await agregar(contenidoPregunta, curso, esperadas[0])).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [borrador]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await agregar(contenidoPregunta, curso, borrador)).status, 409);
    const antes = await (await listarPreguntas(borrador)).json();
    assert.equal((await editar(contenidoPregunta, antes.preguntas[0].id, borrador)).status, 409);
    assert.equal((await eliminar(antes.preguntas[0].id, borrador)).status, 409);
    assert.equal((await editarDatos(contenidoEvaluacion, borrador)).status, 409);
    assert.deepEqual(await (await listarPreguntas(borrador)).json(), antes);
  });

  await t.test("Una inscripcion ausente o un rol revocado impiden consultar el curso", async () => {
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await consultar(cursoVacio)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await agregar()).status, 404);
    assert.equal((await listarPreguntas()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await eliminar()).status, 404);
    assert.equal((await editarDatos()).status, 404);
    assert.equal((await publicar()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await crear()).status, 404);
    assert.equal((await agregar()).status, 404);
    assert.equal((await listarPreguntas()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await eliminar()).status, 404);
    assert.equal((await editarDatos()).status, 404);
    assert.equal((await publicar()).status, 404);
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
    assert.equal((await agregar()).status, 404);
    assert.equal((await listarPreguntas()).status, 404);
    assert.equal((await editar()).status, 404);
    assert.equal((await eliminar()).status, 404);
    assert.equal((await editarDatos()).status, 404);
    assert.equal((await publicar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await agregar()).status, 403);
    assert.equal((await listarPreguntas()).status, 403);
    assert.equal((await editar()).status, 403);
    assert.equal((await eliminar()).status, 403);
    assert.equal((await editarDatos()).status, 403);
    assert.equal((await publicar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await crear()).status, 403);
    assert.equal((await agregar()).status, 403);
    assert.equal((await listarPreguntas()).status, 403);
    assert.equal((await editar()).status, 403);
    assert.equal((await eliminar()).status, 403);
    assert.equal((await editarDatos()).status, 403);
    assert.equal((await publicar()).status, 403);
  });

  await t.test("Oculta errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
