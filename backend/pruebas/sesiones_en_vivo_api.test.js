const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioSesiones } = require("../src/servicio_sesiones");

test("La programacion y consulta de sesiones validan los permisos del curso y la institucion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const instituciones = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const [institucion, otraInstitucion] = instituciones;
  const usuarios = {};
  for (const [nombre, rol] of [["docente", "docentes"], ["otroDocente", "docentes"], ["alumno", "estudiantes"], ["responsable", "responsables_institucion"], ["administrador", "administradores"], ["ajeno", "estudiantes"]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucion, `${nombre}@prueba.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuarios[nombre].id, rol]);
  }
  const cursos = [];
  const clases = [];
  for (const [indice, entidad] of [institucion, institucion, otraInstitucion].entries()) {
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, 'Curso') RETURNING id", [entidad, `C${indice}`])).rows[0].id;
    cursos.push(curso);
    clases.push((await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase', now(), now() + interval '1 hour') RETURNING id", [entidad, curso])).rows[0].id);
  }
  for (const [nombre, rol] of [["docente", "docentes"], ["otroDocente", "docentes"], ["alumno", "estudiantes"]]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucion, cursos[0], usuarios[nombre].id, rol]);
  const sesion = (await datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id) VALUES ($1, $2, $3) RETURNING id", [institucion, clases[0], usuarios.docente.id])).rows[0].id;
  const nuevaClase = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Proxima clase', now() + interval '1 day', now() + interval '25 hours') RETURNING id", [institucion, cursos[0]])).rows[0].id;
  const claseTerminada = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase terminada', now() - interval '2 hours', now() - interval '1 hour') RETURNING id", [institucion, cursos[0]])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  let fallo = false;
  const sesiones = crearServicioSesiones({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucion; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, sesiones });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": otraInstitucion };
  const url = (curso = cursos[0], clase = clases[0]) => `${base}/api/streaming/cursos/${curso}/clases/${clase}/sesion`;
  const consultar = (curso, clase) => fetch(url(curso, clase), { headers });
  const programar = (curso = cursos[0], clase = nuevaClase, contenido = {}) => fetch(url(curso, clase), { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const iniciar = (curso = cursos[0], clase = nuevaClase, contenido = {}) => fetch(`${url(curso, clase)}/inicio`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const finalizar = (curso = cursos[0], clase = nuevaClase, contenido = {}) => fetch(`${url(curso, clase)}/finalizacion`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });

  await t.test("Solo el docente inscrito programa la sesion con su propia identidad", async () => {
    for (const nombre of ["alumno", "responsable", "administrador"]) {
      identidad = usuarios[nombre].cognito_sub;
      assert.equal((await programar()).status, 403);
    }
    identidad = usuarios.docente.cognito_sub;
    const respuesta = await programar();
    assert.equal(respuesta.status, 201);
    const contenido = await respuesta.json();
    assert.equal(contenido.clase_id, nuevaClase);
    assert.equal(contenido.docente_id, usuarios.docente.id);
    assert.equal(contenido.estado, "programada");
    assert.equal(contenido.iniciada_en, null);
    assert.equal(contenido.finalizada_en, null);
    const consulta = await (await consultar(cursos[0], nuevaClase)).json();
    assert.equal(consulta.id, contenido.id);
    assert.equal((await programar()).status, 409);
    assert.equal((await programar(cursos[0], claseTerminada)).status, 409);
    assert.equal((await consultar(cursos[0], claseTerminada)).status, 404);
  });

  await t.test("Solo el docente de la sesion la inicia dentro del horario y conserva la fecha al repetir", async () => {
    for (const nombre of ["alumno", "responsable", "administrador"]) {
      identidad = usuarios[nombre].cognito_sub;
      assert.equal((await iniciar()).status, 403);
    }
    identidad = usuarios.otroDocente.cognito_sub;
    assert.equal((await iniciar()).status, 404);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await iniciar()).status, 409);
    assert.equal((await finalizar()).status, 409);
    assert.equal((await iniciar(cursos[0], claseTerminada)).status, 404);
    assert.equal((await iniciar(cursos[1], clases[1])).status, 404);
    assert.equal((await iniciar(cursos[2], clases[2])).status, 404);
    assert.equal((await iniciar(cursos[0], clases[1])).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE clases SET inicio = clock_timestamp() - interval '1 minute', fin = clock_timestamp() + interval '1 hour' WHERE id = $1", [nuevaClase]);
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await iniciar();
    assert.equal(respuesta.status, 200);
    const contenido = await respuesta.json();
    assert.equal(contenido.estado, "en_curso");
    assert.ok(contenido.iniciada_en);
    assert.equal(contenido.finalizada_en, null);
    const repetida = await iniciar();
    assert.equal(repetida.status, 200);
    assert.equal((await repetida.json()).iniciada_en, contenido.iniciada_en);
    assert.equal((await (await consultar(cursos[0], nuevaClase)).json()).estado, "en_curso");
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE clases SET inicio = clock_timestamp() - interval '2 hours', fin = clock_timestamp() - interval '1 hour' WHERE id = $1", [nuevaClase]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 409);
  });

  await t.test("Solo el docente de la sesion puede cerrarla y repetir conserva ambas fechas", async () => {
    for (const nombre of ["alumno", "responsable", "administrador"]) {
      identidad = usuarios[nombre].cognito_sub;
      assert.equal((await finalizar()).status, 403);
    }
    identidad = usuarios.otroDocente.cognito_sub;
    assert.equal((await finalizar()).status, 404);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await finalizar(cursos[0], claseTerminada)).status, 404);
    assert.equal((await finalizar(cursos[1], clases[1])).status, 404);
    assert.equal((await finalizar(cursos[2], clases[2])).status, 404);
    assert.equal((await finalizar(cursos[0], clases[1])).status, 404);
    const anterior = await (await consultar(cursos[0], nuevaClase)).json();
    const respuesta = await finalizar();
    assert.equal(respuesta.status, 200);
    const cerrada = await respuesta.json();
    assert.equal(cerrada.estado, "finalizada");
    assert.equal(cerrada.iniciada_en, anterior.iniciada_en);
    assert.ok(Date.parse(cerrada.finalizada_en) >= Date.parse(cerrada.iniciada_en));
    const repetida = await finalizar();
    assert.equal(repetida.status, 200);
    assert.deepEqual(await repetida.json(), cerrada);
    assert.deepEqual(await (await consultar(cursos[0], nuevaClase)).json(), cerrada);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE clases SET fin = clock_timestamp() + interval '1 hour' WHERE id = $1", [nuevaClase]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await iniciar()).status, 409);
  });

  await t.test("Valida los datos y el metodo antes del cierre", async () => {
    assert.equal((await finalizar("invalido")).status, 400);
    assert.equal((await finalizar(cursos[0], "invalido")).status, 400);
    for (const contenido of [null, [], { estado: "finalizada" }, { docente_id: usuarios.otroDocente.id }, { finalizada_en: "2026-12-01T00:00:00Z" }]) assert.equal((await finalizar(cursos[0], nuevaClase, contenido)).status, 400);
    const direccion = `${url()}/finalizacion`;
    assert.equal((await fetch(direccion, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(direccion, { method: "POST", headers, body: "{}" })).status, 415);
    const cabeceras = { ...headers, "Content-Type": "application/json" };
    assert.equal((await fetch(direccion, { method: "POST", headers: cabeceras, body: "{" })).status, 400);
    assert.equal((await fetch(direccion, { method: "POST", headers: cabeceras, body: JSON.stringify({ texto: "x".repeat(5000) }) })).status, 413);
    const metodo = await fetch(direccion, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
  });

  await t.test("Valida el cuerpo, los identificadores y la autenticacion al iniciar", async () => {
    assert.equal((await iniciar("invalido")).status, 400);
    assert.equal((await iniciar(cursos[0], "invalido")).status, 400);
    for (const contenido of [null, [], { estado: "en_curso" }, { docente_id: usuarios.otroDocente.id }]) assert.equal((await iniciar(cursos[0], nuevaClase, contenido)).status, 400);
    const direccion = `${url()}/inicio`;
    assert.equal((await fetch(direccion, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(direccion, { method: "POST", headers, body: "{}" })).status, 415);
    const cabeceras = { ...headers, "Content-Type": "application/json" };
    assert.equal((await fetch(direccion, { method: "POST", headers: cabeceras, body: "{" })).status, 400);
    assert.equal((await fetch(direccion, { method: "POST", headers: cabeceras, body: JSON.stringify({ texto: "x".repeat(5000) }) })).status, 413);
    const metodo = await fetch(direccion, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
  });

  await t.test("No permite elegir el docente, la institucion ni el estado desde el cuerpo", async () => {
    identidad = usuarios.docente.cognito_sub;
    for (const contenido of [null, [], "texto", { docente_id: usuarios.alumno.id }, { institucion_id: otraInstitucion }, { estado: "en_curso" }]) {
      assert.equal((await programar(cursos[0], nuevaClase, contenido)).status, 400);
    }
    assert.equal((await programar("invalido")).status, 400);
    assert.equal((await programar(cursos[0], "invalido")).status, 400);
    assert.equal((await fetch(url(), { method: "POST", headers, body: "{}" })).status, 415);
    const cabeceras = { ...headers, "Content-Type": "application/json" };
    assert.equal((await fetch(url(), { method: "POST", headers: cabeceras, body: "{" })).status, 400);
    assert.equal((await fetch(url(), { method: "POST", headers: cabeceras, body: JSON.stringify({ texto: "x".repeat(5000) }) })).status, 413);
    assert.equal((await fetch(url(), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
  });

  await t.test("Impide programar clases de otros cursos o instituciones sin asignacion docente", async () => {
    assert.equal((await programar(cursos[1], clases[1])).status, 404);
    assert.equal((await programar(cursos[2], clases[2])).status, 404);
    assert.equal((await programar(cursos[0], clases[1])).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await programar()).status, 404);
    assert.equal((await iniciar()).status, 404);
    assert.equal((await finalizar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucion, cursos[0], usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Estudiantes y docentes inscritos y gestores consultan los datos de la sesion", async () => {
    for (const nombre of ["alumno", "docente", "responsable", "administrador"]) {
      identidad = usuarios[nombre].cognito_sub;
      const respuesta = await consultar();
      assert.equal(respuesta.status, 200);
      assert.equal(respuesta.headers.get("cache-control"), "no-store");
      const contenido = await respuesta.json();
      assert.equal(contenido.id, sesion);
      assert.equal(contenido.clase_id, clases[0]);
      assert.equal(contenido.estado, "programada");
      assert.equal(contenido.iniciada_en, null);
      assert.deepEqual(Object.keys(contenido).sort(), ["clase_id", "creada_en", "docente_id", "estado", "finalizada_en", "id", "iniciada_en"]);
    }
  });

  await t.test("Oculta cursos ajenos, clases mezcladas y clases sin sesion", async () => {
    identidad = usuarios.responsable.cognito_sub;
    assert.equal((await consultar(cursos[2], clases[2])).status, 404);
    assert.equal((await consultar(cursos[0], clases[1])).status, 404);
    assert.equal((await consultar(cursos[1], clases[1])).status, 404);
    identidad = usuarios.ajeno.cognito_sub;
    assert.equal((await consultar()).status, 404);
  });

  await t.test("La inscripcion y el rol vigente deben coincidir sin confiar en los grupos del token", async () => {
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
  });

  await t.test("Exige autenticacion, identificadores validos y metodos permitidos", async () => {
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await fetch(url())).status, 401);
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(cursos[0], "invalido")).status, 400);
    const respuesta = await fetch(url(), { method: "DELETE", headers });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "GET, POST");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await programar()).status, 404);
    assert.equal((await iniciar()).status, 404);
    assert.equal((await finalizar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await programar()).status, 403);
    assert.equal((await iniciar()).status, 403);
    assert.equal((await finalizar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await programar()).status, 403);
    assert.equal((await iniciar()).status, 403);
    assert.equal((await finalizar()).status, 403);
  });

  await t.test("No revela detalles internos cuando falla el servicio", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const creacion = await programar();
    assert.equal(creacion.status, 503);
    assert.ok(!(await creacion.text()).includes("detalle privado"));
    const inicio = await iniciar();
    assert.equal(inicio.status, 503);
    assert.ok(!(await inicio.text()).includes("detalle privado"));
    const cierre = await finalizar();
    assert.equal(cierre.status, 503);
    assert.ok(!(await cierre.text()).includes("detalle privado"));
  });
});
