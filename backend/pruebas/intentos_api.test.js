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
  let intentoAlumno;

  await t.test("Repetir el inicio conserva el intento y su hora original", async () => {
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 200);
    intentoAlumno = (await respuesta.json()).intento;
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

  await t.test("No inicia fuera del horario ni revela borradores o cursos ajenos", async () => {
    assert.equal((await iniciar(evaluaciones.futura)).status, 409);
    assert.equal((await iniciar(evaluaciones.cerrada)).status, 409);
    assert.equal((await iniciar(evaluaciones.borrador)).status, 404);
    assert.equal((await iniciar(evaluaciones.abierta, cursoAjeno)).status, 404);
    assert.equal((await datos.query("SELECT id FROM intentos_evaluacion")).rows.length, 0);
  });

  await t.test("No reinicia un intento que ya fue finalizado ni muestra su nota", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE intentos_evaluacion SET finalizado_en = clock_timestamp(), porcentaje = 80 WHERE id = $1", [intentoAlumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 200);
    const { intento } = await respuesta.json();
    assert.equal(intento.id, intentoAlumno.id);
    assert.ok(intento.finalizado_en);
    assert.equal(intento.iniciado_en, intentoAlumno.iniciado_en);
    assert.ok(!Object.hasOwn(intento, "porcentaje"));
  });

  await t.test("Exige rol de estudiante e inscripcion vigente", async () => {
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await iniciar()).status, 403);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Valida identificadores, autenticacion, metodo y estado activo", async () => {
    assert.equal((await iniciar("invalido")).status, 400);
    assert.equal((await iniciar(evaluaciones.abierta, "invalido")).status, 400);
    const url = `${base}/api/evaluaciones/cursos/${curso}/${evaluaciones.abierta}/mi-intento`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 403);
  });

  await t.test("Oculta errores internos", async () => {
    fallo = true;
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
