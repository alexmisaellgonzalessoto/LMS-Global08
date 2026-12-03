const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioEvaluaciones } = require("../src/servicio_evaluaciones");

test("El inicio de intentos respeta identidad, inscripcion y horario", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql", "006_evaluaciones_preguntas.sql", "007_intentos_respuestas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const [nombre, rol] of [["alumno", "estudiantes"], ["otro", "estudiantes"], ["docente", "docentes"]]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${nombre}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuario.id, rol]);
    usuarios[nombre] = usuario;
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionA])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica B') RETURNING id", [institucionB])).rows[0].id;
  for (const nombre of ["alumno", "otro"]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios[nombre].id]);
  const evaluaciones = {};
  for (const [nombre, apertura, cierre, publicada] of [["abierta", -3600000, 3600000, true], ["futura", 3600000, 7200000, true], ["cerrada", -7200000, -3600000, true], ["borrador", -3600000, 3600000, false]]) {
    evaluaciones[nombre] = (await datos.query("INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, abre_en, cierra_en, publicada) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id", [institucionA, curso, usuarios.docente.id, nombre, new Date(Date.now() + apertura).toISOString(), new Date(Date.now() + cierre).toISOString(), publicada])).rows[0].id;
  }
  const preguntas = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) SELECT $1, $2, 'Pregunta ' || n, n, 10 FROM generate_series(1, 55) n RETURNING id, orden", [institucionA, evaluaciones.abierta])).rows;
  for (const pregunta of preguntas) {
    await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Primera opcion', 1, true), ($1, $2, 'Segunda opcion', 2, false)", [institucionA, pregunta.id]);
  }
  const preguntaAjena = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Otra pregunta', 1, 10) RETURNING id", [institucionA, evaluaciones.futura])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  let fallo = false;
  const evaluacionesServicio = crearServicioEvaluaciones({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, evaluaciones: evaluacionesServicio });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Usuario-Id": usuarios.otro.id, "X-Institucion-Id": institucionB };
  const iniciar = (evaluacion = evaluaciones.abierta, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/mi-intento?usuario=${usuarios.otro.id}`, { method: "POST", headers });
  const consultar = (evaluacion = evaluaciones.abierta, idCurso = curso, sufijo = "") => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/mi-intento/preguntas${sufijo}`, { headers });
  const responder = (preguntaId, contenido, evaluacion = evaluaciones.abierta, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/mi-intento/respuestas/${preguntaId}`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const finalizar = (contenido = {}, evaluacion = evaluaciones.abierta, idCurso = curso) => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/mi-intento/finalizacion`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const resultado = (evaluacion = evaluaciones.abierta, idCurso = curso, sufijo = "") => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/mi-intento/resultado${sufijo}`, { headers });
  const listarResultados = (evaluacion = evaluaciones.abierta, idCurso = curso, sufijo = "") => fetch(`${base}/api/evaluaciones/cursos/${idCurso}/${evaluacion}/resultados${sufijo}`, { headers });
  let intentoAlumno;

  await t.test("Repetir el inicio conserva el intento y su hora original", async () => {
    assert.equal((await finalizar()).status, 404);
    assert.equal((await resultado()).status, 404);
    assert.equal((await consultar()).status, 404);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 404);
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 200);
    intentoAlumno = (await respuesta.json()).intento;
    assert.equal((await resultado()).status, 409);
    const repetido = (await (await iniciar()).json()).intento;
    assert.deepEqual(repetido, intentoAlumno);
    assert.equal(intentoAlumno.evaluacion_id, evaluaciones.abierta);
    assert.equal(intentoAlumno.finalizado_en, null);
    assert.ok(!Object.hasOwn(intentoAlumno, "porcentaje"));
    assert.ok(!Object.hasOwn(intentoAlumno, "preguntas"));
    identidad = usuarios.otro.cognito_sub;
    const otro = (await (await iniciar()).json()).intento;
    assert.notEqual(otro.id, intentoAlumno.id);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT usuario_id FROM intentos_evaluacion WHERE id = $1", [intentoAlumno.id])).rows, [{ usuario_id: usuarios.alumno.id }]);
    assert.equal((await datos.query("SELECT id FROM intentos_evaluacion")).rows.length, 2);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("El intento propio permite paginar preguntas y opciones sin revelar soluciones", async () => {
    const respuesta = await consultar(evaluaciones.abierta, curso, `?usuario=${usuarios.otro.id}`);
    assert.equal(respuesta.status, 200);
    const a = await respuesta.json();
    const b = await (await consultar(evaluaciones.abierta, curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.preguntas.length, 50);
    assert.equal(b.preguntas.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.preguntas, ...b.preguntas];
    assert.deepEqual(todas.map(pregunta => pregunta.orden), Array.from({ length: 55 }, (_, indice) => indice + 1));
    assert.equal(new Set(todas.map(pregunta => pregunta.id)).size, 55);
    for (const pregunta of todas) {
      assert.equal(pregunta.puntaje, 10);
      assert.equal(pregunta.opcion_seleccionada_id, null);
      assert.deepEqual(Object.keys(pregunta).sort(), ["enunciado", "id", "opcion_seleccionada_id", "opciones", "orden", "puntaje"]);
      assert.deepEqual(pregunta.opciones.map(opcion => opcion.orden), [1, 2]);
      for (const opcion of pregunta.opciones) assert.deepEqual(Object.keys(opcion).sort(), ["id", "orden", "texto"]);
    }
    assert.equal((await consultar(evaluaciones.abierta, curso, `?despues=${preguntaAjena}`)).status, 400);
    assert.equal((await consultar(evaluaciones.abierta, curso, "?despues=invalido")).status, 400);
  });

  await t.test("Guarda y cambia la respuesta propia sin revelar aciertos", async () => {
    const { preguntas: lista } = await (await consultar()).json();
    const pregunta = lista[0];
    for (const opcion of pregunta.opciones) {
      const respuesta = await responder(pregunta.id, { opcion_id: opcion.id });
      assert.equal(respuesta.status, 200);
      const dato = (await respuesta.json()).respuesta;
      assert.deepEqual(Object.keys(dato).sort(), ["opcion_id", "pregunta_id", "respondida_en"]);
      assert.equal(dato.opcion_id, opcion.id);
      assert.equal(dato.pregunta_id, pregunta.id);
    }
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT intento_id, pregunta_id, opcion_id FROM respuestas_evaluacion")).rows, [{ intento_id: intentoAlumno.id, pregunta_id: pregunta.id, opcion_id: pregunta.opciones[1].id }]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await responder(pregunta.id, { opcion_id: lista[1].opciones[0].id })).status, 404);
    assert.equal((await responder(preguntaAjena, { opcion_id: pregunta.opciones[0].id })).status, 404);
    assert.equal((await responder(pregunta.id, { opcion_id: pregunta.opciones[0].id }, evaluaciones.abierta, cursoAjeno)).status, 404);
    for (const contenido of [null, [], {}, { opcion_id: "invalido" }, { opcion_id: pregunta.opciones[0].id, usuario_id: usuarios.otro.id }]) assert.equal((await responder(pregunta.id, contenido)).status, 400);
    assert.equal((await responder("invalido", { opcion_id: pregunta.opciones[0].id })).status, 400);
  });

  await t.test("Recupera las opciones guardadas en ambas paginas sin mezclar estudiantes", async () => {
    const primera = await (await consultar()).json();
    const segunda = await (await consultar(evaluaciones.abierta, curso, `?despues=${primera.siguiente}`)).json();
    const pregunta = primera.preguntas[0];
    const ultima = segunda.preguntas[4];
    assert.equal(pregunta.opcion_seleccionada_id, pregunta.opciones[1].id);
    assert.equal(ultima.opcion_seleccionada_id, null);
    assert.equal((await responder(ultima.id, { opcion_id: ultima.opciones[1].id })).status, 200);
    const repetida = await (await consultar(evaluaciones.abierta, curso, `?despues=${primera.siguiente}`)).json();
    assert.equal(repetida.preguntas[4].opcion_seleccionada_id, ultima.opciones[1].id);
    identidad = usuarios.otro.cognito_sub;
    const otro = await (await consultar()).json();
    assert.ok(otro.preguntas.every(fila => fila.opcion_seleccionada_id === null));
    assert.equal((await responder(pregunta.id, { opcion_id: pregunta.opciones[0].id })).status, 200);
    const propia = await (await consultar()).json();
    assert.equal(propia.preguntas[0].opcion_seleccionada_id, pregunta.opciones[0].id);
    identidad = usuarios.alumno.cognito_sub;
    assert.equal((await (await consultar()).json()).preguntas[0].opcion_seleccionada_id, pregunta.opciones[1].id);
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await responder(pregunta.id, { opcion_id: pregunta.opciones[1].id })).status, 200);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("La consulta de preguntas tambien respeta la apertura y el cierre", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() + interval '1 hour', cierra_en = clock_timestamp() + interval '2 hours' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 409);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '2 hours', cierra_en = clock_timestamp() - interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 409);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("No inicia fuera del horario ni revela borradores o cursos ajenos", async () => {
    assert.equal((await iniciar(evaluaciones.futura)).status, 409);
    assert.equal((await iniciar(evaluaciones.cerrada)).status, 409);
    assert.equal((await iniciar(evaluaciones.borrador)).status, 404);
    assert.equal((await consultar(evaluaciones.borrador)).status, 404);
    assert.equal((await iniciar(evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await consultar(evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await datos.query("SELECT id FROM intentos_evaluacion")).rows.length, 0);
  });

  await t.test("Finaliza con nota ponderada, conserva el resultado y bloquea cambios", async () => {
    assert.equal((await finalizar({ porcentaje: 100 })).status, 400);
    assert.equal((await finalizar({}, "invalido")).status, 400);
    assert.equal((await finalizar({}, evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await finalizar({}, evaluaciones.borrador)).status, 404);
    const { preguntas: lista } = await (await consultar()).json();
    await responder(lista[0].id, { opcion_id: lista[0].opciones[0].id });
    await responder(lista[1].id, { opcion_id: lista[1].opciones[1].id });
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE preguntas_evaluacion SET puntaje = 20 WHERE id = $1", [lista[0].id]);
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() + interval '1 hour', cierra_en = clock_timestamp() + interval '2 hours' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await finalizar()).status, 409);
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT finalizado_en FROM intentos_evaluacion WHERE id = $1", [intentoAlumno.id])).rows[0].finalizado_en, null);
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await finalizar();
    assert.equal(respuesta.status, 200);
    const original = (await respuesta.json()).intento;
    assert.deepEqual(Object.keys(original).sort(), ["evaluacion_id", "finalizado_en", "id", "iniciado_en"]);
    assert.ok(original.finalizado_en);
    assert.equal(original.id, intentoAlumno.id);
    assert.deepEqual((await (await finalizar()).json()).intento, original);
    assert.equal((await responder(lista[0].id, { opcion_id: lista[0].opciones[1].id })).status, 409);
    await datos.exec("RESET ROLE");
    assert.equal(Number((await datos.query("SELECT porcentaje FROM intentos_evaluacion WHERE id = $1", [intentoAlumno.id])).rows[0].porcentaje), 3.57);
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '2 hours', cierra_en = clock_timestamp() - interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await resultado()).status, 409);
    assert.equal((await finalizar()).status, 200);
    await datos.exec("RESET ROLE");
    assert.equal(Number((await datos.query("SELECT porcentaje FROM intentos_evaluacion WHERE usuario_id = $1", [usuarios.otro.id])).rows[0].porcentaje), 0);
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = usuarios.alumno.cognito_sub;
    assert.deepEqual((await (await finalizar()).json()).intento, original);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Consulta solo la nota propia cuando la evaluacion cerro y el intento finalizo", async () => {
    assert.equal((await resultado()).status, 409);
    assert.equal((await resultado("invalido")).status, 400);
    assert.equal((await resultado(evaluaciones.abierta, "invalido")).status, 400);
    assert.equal((await resultado(evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await resultado(evaluaciones.borrador)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '2 hours', cierra_en = clock_timestamp() - interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await resultado(evaluaciones.abierta, curso, `?usuario_id=${usuarios.otro.id}`);
    assert.equal(respuesta.status, 200);
    const propio = (await respuesta.json()).resultado;
    assert.deepEqual(Object.keys(propio).sort(), ["evaluacion_id", "finalizado_en", "id", "iniciado_en", "porcentaje"]);
    assert.equal(propio.id, intentoAlumno.id);
    assert.equal(propio.porcentaje, 3.57);
    identidad = usuarios.otro.cognito_sub;
    const ajeno = (await (await resultado()).json()).resultado;
    assert.notEqual(ajeno.id, propio.id);
    assert.equal(ajeno.porcentaje, 0);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("El docente asignado pagina resultados finales y conserva el historial sin inscripcion", async () => {
    assert.equal((await listarResultados()).status, 403);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await listarResultados()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, curso, usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '2 hours', cierra_en = clock_timestamp() - interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    const adicionales = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) SELECT $1, gen_random_uuid(), 'historico' || n || '@a.invalid', 'Estudiante ' || n FROM generate_series(1, 51) n RETURNING id", [institucionA])).rows;
    for (const usuario of adicionales) await datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id, iniciado_en, finalizado_en, porcentaje) VALUES ($1, $2, $3, clock_timestamp() - interval '2 hours', clock_timestamp() - interval '1 hour', 75)", [institucionA, evaluaciones.abierta, usuario.id]);
    await datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id) VALUES ($1, $2, $3)", [institucionA, evaluaciones.abierta, usuarios.docente.id]);
    const ajeno = (await datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id) VALUES ($1, $2, $3) RETURNING id", [institucionA, evaluaciones.futura, usuarios.alumno.id])).rows[0].id;
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await listarResultados();
    assert.equal(respuesta.status, 200);
    const primera = await respuesta.json();
    const segunda = await (await listarResultados(evaluaciones.abierta, curso, `?despues=${primera.siguiente}`)).json();
    assert.equal(primera.resultados.length, 50);
    assert.equal(segunda.resultados.length, 3);
    assert.equal(segunda.siguiente, null);
    const todas = [...primera.resultados, ...segunda.resultados];
    assert.equal(new Set(todas.map(fila => fila.id)).size, 53);
    assert.deepEqual(todas.map(fila => fila.id), todas.map(fila => fila.id).sort());
    assert.equal(todas.find(fila => fila.usuario_id === usuarios.alumno.id).porcentaje, 3.57);
    for (const fila of todas) {
      assert.deepEqual(Object.keys(fila).sort(), ["finalizado_en", "id", "iniciado_en", "nombre", "porcentaje", "usuario_id"]);
      assert.equal(typeof fila.porcentaje, "number");
    }
    assert.equal((await listarResultados(evaluaciones.abierta, curso, `?despues=${ajeno}`)).status, 400);
    assert.equal((await listarResultados(evaluaciones.abierta, curso, "?despues=invalido")).status, 400);
    assert.equal((await listarResultados(evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await listarResultados(evaluaciones.borrador)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionA, usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 403);
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'responsables_institucion')", [institucionA, usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 200);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await listarResultados()).status, 403);
    await datos.exec("RESET ROLE; UPDATE instituciones SET activa = true");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucionA, usuarios.docente.id]);
    await datos.query("UPDATE evaluaciones SET abre_en = clock_timestamp() - interval '1 hour', cierra_en = clock_timestamp() + interval '1 hour' WHERE id = $1", [evaluaciones.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("No reinicia un intento que ya fue finalizado ni muestra su nota", async () => {
    await datos.exec("RESET ROLE");
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 200);
    const { intento } = await respuesta.json();
    assert.equal(intento.id, intentoAlumno.id);
    assert.ok(intento.finalizado_en);
    assert.equal(intento.iniciado_en, intentoAlumno.iniciado_en);
    assert.ok(!Object.hasOwn(intento, "porcentaje"));
    assert.equal((await consultar()).status, 409);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 409);
  });

  await t.test("Exige rol de estudiante e inscripcion vigente", async () => {
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await iniciar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await resultado()).status, 403);
    assert.equal((await finalizar()).status, 403);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 403);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 404);
    assert.equal((await resultado()).status, 404);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 404);
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Valida identificadores, autenticacion, metodo y estado activo", async () => {
    assert.equal((await iniciar("invalido")).status, 400);
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await iniciar(evaluaciones.abierta, "invalido")).status, 400);
    assert.equal((await consultar(evaluaciones.abierta, "invalido")).status, 400);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluaciones.abierta}/mi-intento`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const urlListado = `${base}/api/evaluaciones/cursos/${curso}/${evaluaciones.abierta}/resultados`;
    assert.equal((await fetch(urlListado)).status, 401);
    const metodoListado = await fetch(urlListado, { method: "POST", headers });
    assert.equal(metodoListado.status, 405);
    assert.equal(metodoListado.headers.get("allow"), "GET");
    assert.equal((await listarResultados("invalido")).status, 400);
    const urlResultado = `${url}/resultado`;
    assert.equal((await fetch(urlResultado)).status, 401);
    const metodoResultado = await fetch(urlResultado, { method: "PUT", headers });
    assert.equal(metodoResultado.status, 405);
    assert.equal(metodoResultado.headers.get("allow"), "GET");
    const urlFinalizacion = `${url}/finalizacion`;
    assert.equal((await fetch(urlFinalizacion, { method: "PUT" })).status, 401);
    const metodoFinalizacion = await fetch(urlFinalizacion, { headers });
    assert.equal(metodoFinalizacion.status, 405);
    assert.equal(metodoFinalizacion.headers.get("allow"), "PUT");
    const urlRespuesta = `${url}/respuestas/${preguntas[0].id}`;
    assert.equal((await fetch(urlRespuesta, { method: "PUT" })).status, 401);
    const metodoRespuesta = await fetch(urlRespuesta, { headers });
    assert.equal(metodoRespuesta.status, 405);
    assert.equal(metodoRespuesta.headers.get("allow"), "PUT");
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
    assert.equal((await fetch(`${url}/preguntas`)).status, 401);
    const metodoPreguntas = await fetch(`${url}/preguntas`, { method: "POST", headers });
    assert.equal(metodoPreguntas.status, 405);
    assert.equal(metodoPreguntas.headers.get("allow"), "GET");
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 404);
    assert.equal((await resultado()).status, 404);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 404);
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await resultado()).status, 403);
    assert.equal((await finalizar()).status, 403);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await resultado()).status, 403);
    assert.equal((await finalizar()).status, 403);
    assert.equal((await responder(preguntas[0].id, { opcion_id: "00000000-0000-4000-8000-000000000003" })).status, 403);
  });

  await t.test("Oculta errores internos", async () => {
    fallo = true;
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const consulta = await resultado();
    assert.equal(consulta.status, 503);
    assert.ok(!(await consulta.text()).includes("detalle privado"));
    const listado = await listarResultados();
    assert.equal(listado.status, 503);
    assert.ok(!(await listado.text()).includes("detalle privado"));
  });
});
