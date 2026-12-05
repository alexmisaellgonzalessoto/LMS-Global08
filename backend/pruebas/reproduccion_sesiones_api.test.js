const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioSesiones } = require("../src/servicio_sesiones");

test("La reproduccion entrega enlaces solo para sesiones activas de cursos autorizados", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const usuarios = {};
  for (const [nombre, rol] of [["docente", "docentes"], ["alumno", "estudiantes"], ["responsable", "responsables_institucion"], ["administrador", "administradores"], ["ajeno", "estudiantes"]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucion, `${nombre}@prueba.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuarios[nombre].id, rol]);
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Curso') RETURNING id", [institucion])).rows[0].id;
  const otroCurso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'OTRO', 'Otro curso') RETURNING id", [institucion])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Curso ajeno') RETURNING id", [otraInstitucion])).rows[0].id;
  const claseAjena = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase ajena', now(), now() + interval '1 hour') RETURNING id", [otraInstitucion, cursoAjeno])).rows[0].id;
  for (const [nombre, rol] of [["docente", "docentes"], ["alumno", "estudiantes"]]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucion, curso, usuarios[nombre].id, rol]);
  const clases = {};
  const flujos = {};
  for (const [nombre, estado, asignada, horario] of [["activa", "en_curso", true, "actual"], ["programada", "programada", true, "actual"], ["finalizada", "finalizada", true, "actual"], ["sinFlujo", "en_curso", false, "actual"], ["terminada", "en_curso", true, "pasado"], ["futura", "en_curso", true, "futuro"], ["sinSesion", null, false, "actual"]]) {
    const inicio = horario === "futuro" ? "clock_timestamp() + interval '1 day'" : "clock_timestamp() - interval '2 hours'";
    const fin = horario === "pasado" ? "clock_timestamp() - interval '1 hour'" : horario === "futuro" ? "clock_timestamp() + interval '25 hours'" : "clock_timestamp() + interval '1 hour'";
    const clase = (await datos.query(`INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, $3, ${inicio}, ${fin}) RETURNING id`, [institucion, curso, nombre])).rows[0].id;
    clases[nombre] = clase;
    if (!estado) continue;
    const sesion = (await datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en) VALUES ($1, $2, $3, $4::varchar, clock_timestamp() - interval '1 hour', CASE WHEN $4::varchar = 'programada' THEN NULL ELSE clock_timestamp() - interval '5 minutes' END, CASE WHEN $4::varchar = 'finalizada' THEN clock_timestamp() ELSE NULL END) RETURNING id", [institucion, clase, usuarios.docente.id, estado])).rows[0].id;
    if (asignada) {
      flujos[nombre] = `arn:aws:kinesisvideo:us-east-2:123456789012:stream/prueba-${nombre}/1700000000000`;
      await datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [institucion, sesion, flujos[nombre]]);
    }
  }
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  let fallo = false;
  const llamadas = [];
  const sesiones = crearServicioSesiones({
    resolverInstitucion: async () => institucion,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} }),
    reproductor: { reproducir: async flujo => { llamadas.push(flujo); if (fallo) throw new Error("token privado de Kinesis"); return { url: `https://reproductor.invalid/video?token=prueba${llamadas.length}`, formato: "HLS", vence_en_segundos: 300 }; }, cerrar: () => {} }
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, sesiones });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": otraInstitucion };
  const url = (idClase = clases.activa, idCurso = curso) => `${base}/api/streaming/cursos/${idCurso}/clases/${idClase}/sesion/reproduccion`;
  const consultar = (idClase, idCurso) => fetch(url(idClase, idCurso), { headers });

  await t.test("Genera un enlace por solicitud usando exclusivamente el flujo asociado", async () => {
    const enlaces = [];
    for (const nombre of ["alumno", "docente", "responsable", "administrador"]) {
      identidad = usuarios[nombre].cognito_sub;
      const respuesta = await consultar();
      assert.equal(respuesta.status, 200);
      assert.equal(respuesta.headers.get("cache-control"), "no-store");
      const contenido = await respuesta.json();
      assert.deepEqual(Object.keys(contenido).sort(), ["formato", "url", "vence_en_segundos"]);
      assert.equal(contenido.formato, "HLS");
      assert.equal(contenido.vence_en_segundos, 300);
      enlaces.push(contenido.url);
    }
    assert.equal(new Set(enlaces).size, 4);
    assert.deepEqual(llamadas, Array(4).fill(flujos.activa));
  });

  await t.test("No solicita enlaces para sesiones inactivas, sin flujo o fuera de horario", async () => {
    const anteriores = llamadas.length;
    for (const nombre of ["programada", "finalizada", "sinFlujo", "terminada", "futura"]) assert.equal((await consultar(clases[nombre])).status, 409);
    assert.equal((await consultar(clases.sinSesion)).status, 404);
    assert.equal(llamadas.length, anteriores);
  });

  await t.test("Rechaza cursos ajenos, referencias mezcladas y participantes sin el rol vigente", async () => {
    const anteriores = llamadas.length;
    assert.equal((await consultar(claseAjena, cursoAjeno)).status, 404);
    assert.equal((await consultar(clases.activa, otroCurso)).status, 404);
    identidad = usuarios.ajeno.cognito_sub;
    assert.equal((await consultar()).status, 404);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal(llamadas.length, anteriores);
    identidad = usuarios.docente.cognito_sub;
  });

  await t.test("Exige autenticacion, identificadores validos y metodo GET", async () => {
    const anteriores = llamadas.length;
    assert.equal((await fetch(url())).status, 401);
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(clases.activa, "invalido")).status, 400);
    const metodo = await fetch(url(), { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
    assert.equal(llamadas.length, anteriores);
  });

  await t.test("Un error del reproductor no expone tokens ni impide la siguiente solicitud", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("token privado"));
    fallo = false;
    assert.equal((await consultar()).status, 200);
  });

  await t.test("No emite enlaces nuevos despues de finalizar la sesion", async () => {
    const cierre = await fetch(url().replace("/reproduccion", "/finalizacion"), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{}" });
    assert.equal(cierre.status, 200);
    const anteriores = llamadas.length;
    assert.equal((await consultar()).status, 409);
    assert.equal(llamadas.length, anteriores);
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos antes de llamar al reproductor", async () => {
    const anteriores = llamadas.length;
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal(llamadas.length, anteriores);
  });
});
