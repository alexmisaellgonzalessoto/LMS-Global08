const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioTareas } = require("../src/servicio_tareas");

test("Las entregas usan la identidad autenticada y respetan permisos y plazo", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql"]) {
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
  for (const nombre of ["alumno", "otro"]) {
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios[nombre].id]);
  }
  const tareas = [];
  for (const publicada of [true, false]) {
    tareas.push((await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) VALUES ($1, $2, $3, 'Tarea', clock_timestamp() + interval '1 day', $4) RETURNING id", [institucionA, curso, usuarios.docente.id, publicada])).rows[0].id);
  }
  const [tarea, borrador] = tareas;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  const servicio = crearServicioTareas({
    resolverInstitucion: async () => institucionA,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, tareas: servicio });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "Content-Type": "application/json", "X-Usuario-Id": usuarios.otro.id, "X-Institucion-Id": institucionB };
  const entregar = (contenido = { contenido: " Mi respuesta " }, idCurso = curso, idTarea = tarea) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/mi-entrega?usuario=${usuarios.otro.id}`, { method: "PUT", headers, body: JSON.stringify(contenido) });
  const consultar = (idCurso = curso, idTarea = tarea) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/mi-entrega?usuario=${usuarios.otro.id}`, { headers });
  const consultarNota = (idCurso = curso, idTarea = tarea) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/mi-calificacion?usuario=${usuarios.otro.id}`, { headers });

  await t.test("Guarda y reemplaza solo la respuesta del estudiante autenticado", async () => {
    assert.equal((await consultar()).status, 404);
    const respuesta = await entregar();
    assert.equal(respuesta.status, 200);
    const primera = (await respuesta.json()).entrega;
    assert.equal(primera.usuario_id, usuarios.alumno.id);
    assert.equal(primera.tarea_id, tarea);
    assert.equal(primera.contenido, "Mi respuesta");
    const segunda = (await (await entregar({ contenido: "Respuesta corregida" })).json()).entrega;
    assert.equal(segunda.id, primera.id);
    assert.equal(segunda.contenido, "Respuesta corregida");
    identidad = usuarios.otro.cognito_sub;
    const otra = (await (await entregar({ contenido: "Respuesta independiente" })).json()).entrega;
    assert.notEqual(otra.id, primera.id);
    assert.equal(otra.usuario_id, usuarios.otro.id);
    identidad = usuarios.alumno.cognito_sub;
    assert.equal((await datos.query("SELECT id FROM entregas")).rows.length, 0);
  });

  await t.test("Cada estudiante consulta solo su respuesta aunque se indique otro usuario", async () => {
    for (const [nombre, contenido] of [["alumno", "Respuesta corregida"], ["otro", "Respuesta independiente"]]) {
      identidad = usuarios[nombre].cognito_sub;
      const respuesta = await consultar();
      assert.equal(respuesta.status, 200);
      const { entrega } = await respuesta.json();
      assert.equal(entrega.usuario_id, usuarios[nombre].id);
      assert.equal(entrega.tarea_id, tarea);
      assert.equal(entrega.contenido, contenido);
    }
    identidad = usuarios.alumno.cognito_sub;
    assert.equal((await consultar(cursoAjeno)).status, 404);
    assert.equal((await consultar(curso, borrador)).status, 404);
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "invalido")).status, 400);
    assert.equal((await consultar(curso, "00000000-0000-4000-8000-000000000099")).status, 404);
    assert.equal((await fetch(`${base}/api/tareas/cursos/${curso}/${tarea}/mi-entrega`)).status, 401);
  });

  await t.test("Cada estudiante consulta solo su nota y retroalimentacion despues del cierre", async () => {
    assert.equal((await consultarNota()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 day' WHERE id = $1", [tarea]);
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, curso, usuarios.docente.id]);
    const entregas = (await datos.query("SELECT id, usuario_id FROM entregas WHERE tarea_id = $1", [tarea])).rows;
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = usuarios.docente.cognito_sub;
    for (const [nombre, porcentaje] of [["alumno", 0], ["otro", 85.75]]) {
      const entrega = entregas.find(fila => fila.usuario_id === usuarios[nombre].id);
      const respuesta = await fetch(`${base}/api/tareas/cursos/${curso}/${tarea}/entregas/${entrega.id}/calificacion`, {
        method: "PUT", headers, body: JSON.stringify({ porcentaje, retroalimentacion: `Revision de ${nombre}` })
      });
      assert.equal(respuesta.status, 200);
    }
    for (const [nombre, porcentaje] of [["alumno", 0], ["otro", 85.75]]) {
      identidad = usuarios[nombre].cognito_sub;
      const respuesta = await consultarNota();
      assert.equal(respuesta.status, 200);
      const { calificacion } = await respuesta.json();
      assert.equal(calificacion.entrega_id, entregas.find(fila => fila.usuario_id === usuarios[nombre].id).id);
      assert.equal(calificacion.porcentaje, porcentaje);
      assert.equal(calificacion.retroalimentacion, `Revision de ${nombre}`);
      assert.ok(!Object.hasOwn(calificacion, "calificador_id"));
    }
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 day' WHERE id = $1", [tarea]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("La consulta de notas valida referencias, autenticacion y metodo", async () => {
    assert.equal((await consultarNota(cursoAjeno)).status, 404);
    assert.equal((await consultarNota(curso, borrador)).status, 404);
    assert.equal((await consultarNota("invalido")).status, 400);
    assert.equal((await consultarNota(curso, "invalido")).status, 400);
    const url = `${base}/api/tareas/cursos/${curso}/${tarea}/mi-calificacion`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "PUT", headers, body: '{"porcentaje":100}' });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Un usuario que pierde el rol de estudiante no puede consultar entregas", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultarNota()).status, 403);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'estudiantes')", [institucionA, usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Rechaza borradores, cursos ajenos y solicitudes sin rol de estudiante", async () => {
    assert.equal((await entregar({ contenido: "Intento" }, curso, borrador)).status, 404);
    assert.equal((await entregar({ contenido: "Intento" }, cursoAjeno)).status, 404);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await entregar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultarNota()).status, 403);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("Valida contenido y no permite elegir otro autor o una fecha de entrega", async () => {
    for (const contenido of [null, [], {}, { contenido: " " }, { contenido: 7 }, { contenido: "Respuesta", usuario_id: usuarios.otro.id }, { contenido: "Respuesta", entregada_en: "2001-01-01" }]) {
      assert.equal((await entregar(contenido)).status, 400);
    }
    assert.equal((await entregar({ contenido: "Respuesta" }, "invalido")).status, 400);
    assert.equal((await entregar({ contenido: "Respuesta" }, curso, "invalido")).status, 400);
    assert.equal((await entregar({ contenido: "x".repeat(20001) })).status, 400);
    const url = `${base}/api/tareas/cursos/${curso}/${tarea}/mi-entrega`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"contenido":"Respuesta"}' })).status, 401);
    const metodo = await fetch(url, { method: "DELETE", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, PUT");
  });

  await t.test("Admite respuestas de 20000 caracteres y rechaza solicitudes que exceden el limite de lectura", async () => {
    const contenido = "á".repeat(20000);
    const guardada = await entregar({ contenido });
    assert.equal(guardada.status, 200);
    assert.equal((await guardada.json()).entrega.contenido, contenido);
    assert.equal((await (await consultar()).json()).entrega.contenido, contenido);
    assert.equal((await entregar({ contenido: "x".repeat(131072) })).status, 413);
    assert.equal((await entregar({ contenido: "Respuesta corregida" })).status, 200);
  });

  await t.test("El plazo vencido bloquea cambios y conserva las respuestas anteriores", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tarea]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await entregar({ contenido: "Respuesta tardia" })).status, 409);
    const consulta = await consultar();
    assert.equal(consulta.status, 200);
    assert.equal((await consulta.json()).entrega.contenido, "Respuesta corregida");
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT contenido FROM entregas WHERE usuario_id = $1", [usuarios.alumno.id])).rows, [{ contenido: "Respuesta corregida" }]);
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 day' WHERE id = $1", [tarea]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Una inscripcion retirada impide nuevas entregas", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await entregar()).status, 404);
    assert.equal((await consultar()).status, 404);
    assert.equal((await consultarNota()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await entregar()).status, 404);
    assert.equal((await consultar()).status, 404);
    assert.equal((await consultarNota()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await entregar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultarNota()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await entregar()).status, 403);
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultarNota()).status, 403);
  });
});
