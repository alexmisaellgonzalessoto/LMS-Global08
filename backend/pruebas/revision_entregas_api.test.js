const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioTareas } = require("../src/servicio_tareas");

test("La revision de entregas exige permiso docente o administrativo sobre el curso", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const [nombre, rol] of [["responsable", "responsables_institucion"], ["docente", "docentes"], ["otroDocente", "docentes"], ["alumno", "estudiantes"]]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${nombre}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuario.id, rol]);
    usuarios[nombre] = usuario;
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionA])).rows[0].id;
  await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, curso, usuarios.docente.id]);
  const tareas = [];
  for (const titulo of ["Con entregas", "Sin entregas"]) {
    tareas.push((await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) VALUES ($1, $2, $3, $4, '2001-01-01T00:00:00Z', true) RETURNING id", [institucionA, curso, usuarios.docente.id, titulo])).rows[0].id);
  }
  const [tarea, tareaVacia] = tareas;
  const alumnos = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) SELECT $1, gen_random_uuid(), 'alumno' || n || '@a.invalid', 'Alumno ' || n FROM generate_series(1, 55) n RETURNING id", [institucionA])).rows;
  for (const alumno of alumnos) {
    await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta guardada')", [institucionA, tarea, alumno.id]);
  }
  const ajeno = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'ajeno@b.invalid', 'Ajeno') RETURNING id", [institucionB])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Curso B') RETURNING id", [institucionB])).rows[0].id;
  const tareaAjena = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Privada B', now()) RETURNING id", [institucionB, cursoAjeno, ajeno])).rows[0].id;
  const entregaAjena = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Privada B') RETURNING id", [institucionB, tareaAjena, ajeno])).rows[0].id;
  const entregaA = (await datos.query("SELECT id FROM entregas WHERE institucion_id = $1 AND tarea_id = $2 ORDER BY id LIMIT 1", [institucionA, tarea])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.docente.cognito_sub;
  let fallo = false;
  const tareasServicio = crearServicioTareas({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, tareas: tareasServicio });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (idCurso = curso, idTarea = tarea, sufijo = "") => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/entregas${sufijo}`, { headers });
  const calificar = (contenido = { porcentaje: 85.5, retroalimentacion: " Buen trabajo " }, idCurso = curso, idTarea = tarea, idEntrega = entregaA) => fetch(`${base}/api/tareas/cursos/${idCurso}/${idTarea}/entregas/${idEntrega}/calificacion`, {
    method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido)
  });

  await t.test("El docente pagina respuestas y autores incluso despues del vencimiento", async () => {
    const primera = await consultar();
    assert.equal(primera.status, 200);
    const a = await primera.json();
    const b = await (await consultar(curso, tarea, `?despues=${a.siguiente}`)).json();
    assert.equal(a.entregas.length, 50);
    assert.equal(b.entregas.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.entregas, ...b.entregas];
    assert.equal(new Set(todas.map(entrega => entrega.id)).size, 55);
    assert.ok(todas.every(entrega => entrega.nombre.startsWith("Alumno ") && entrega.contenido === "Respuesta guardada"));
    assert.equal((await datos.query("SELECT id FROM entregas")).rows.length, 0);
  });

  await t.test("El responsable accede a tareas vacias y conserva la revision de entregas historicas", async () => {
    identidad = usuarios.responsable.cognito_sub;
    assert.deepEqual(await (await consultar(curso, tareaVacia)).json(), { entregas: [], siguiente: null });
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [alumnos[0].id]);
    await datos.exec("SET ROLE lms_aplicacion");
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, tarea, `?despues=${a.siguiente}`)).json();
    assert.equal(a.entregas.length + b.entregas.length, 55);
  });

  await t.test("Docentes y responsables registran y corrigen una calificacion con su identidad", async () => {
    for (const [nombre, porcentaje] of [["docente", 85.5], ["responsable", 95]]) {
      identidad = usuarios[nombre].cognito_sub;
      const respuesta = await calificar({ porcentaje, retroalimentacion: " Buen trabajo " });
      assert.equal(respuesta.status, 200);
      const { calificacion } = await respuesta.json();
      assert.equal(calificacion.entrega_id, entregaA);
      assert.equal(calificacion.calificador_id, usuarios[nombre].id);
      assert.equal(calificacion.porcentaje, porcentaje);
      assert.equal(calificacion.retroalimentacion, "Buen trabajo");
    }
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT entrega_id FROM calificaciones_entregas WHERE entrega_id = $1", [entregaA])).rows.length, 1);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("No califica antes del cierre y conserva la nota anterior", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 day' WHERE id = $1", [tarea]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await calificar({ porcentaje: 0 })).status, 409);
    await datos.exec("RESET ROLE");
    assert.equal(Number((await datos.query("SELECT porcentaje FROM calificaciones_entregas WHERE entrega_id = $1", [entregaA])).rows[0].porcentaje), 95);
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 day' WHERE id = $1", [tarea]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Valida porcentaje, retroalimentacion, pertenencia y metodo de calificacion", async () => {
    for (const contenido of [null, [], {}, { porcentaje: -1 }, { porcentaje: 100.01 }, { porcentaje: "85" },
      { porcentaje: 85.555 }, { porcentaje: 80, retroalimentacion: 7 }, { porcentaje: 80, calificador_id: usuarios.alumno.id }]) {
      assert.equal((await calificar(contenido)).status, 400);
    }
    for (const porcentaje of [0, 100]) assert.equal((await calificar({ porcentaje })).status, 200);
    assert.equal((await calificar({ porcentaje: 80 }, "invalido")).status, 400);
    assert.equal((await calificar({ porcentaje: 80 }, curso, "invalido")).status, 400);
    assert.equal((await calificar({ porcentaje: 80 }, curso, tarea, "invalido")).status, 400);
    assert.equal((await calificar({ porcentaje: 80 }, curso, tareaVacia, entregaA)).status, 404);
    assert.equal((await calificar({ porcentaje: 80 }, curso, tarea, entregaAjena)).status, 404);
    assert.equal((await calificar({ porcentaje: 80 }, cursoAjeno, tareaAjena, entregaAjena)).status, 404);
    const url = `${base}/api/tareas/cursos/${curso}/${tarea}/entregas/${entregaA}/calificacion`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"porcentaje":80}' })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
  });

  await t.test("Un docente no puede calificar su propia entrega", async () => {
    await datos.exec("RESET ROLE");
    const propia = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta propia') RETURNING id", [institucionA, tarea, usuarios.docente.id])).rows[0].id;
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await calificar({ porcentaje: 100 }, curso, tarea, propia)).status, 403);
    identidad = usuarios.responsable.cognito_sub;
  });

  await t.test("No permite estudiantes, docentes no asignados ni referencias a otras instituciones", async () => {
    assert.equal((await consultar(cursoAjeno, tareaAjena)).status, 404);
    assert.equal((await consultar(curso, tareaAjena)).status, 404);
    assert.equal((await consultar(curso, tarea, `?despues=${entregaAjena}`)).status, 400);
    identidad = usuarios.alumno.cognito_sub;
    assert.equal((await consultar()).status, 403);
    assert.equal((await calificar()).status, 403);
    identidad = usuarios.otroDocente.cognito_sub;
    assert.equal((await consultar()).status, 404);
    assert.equal((await calificar()).status, 404);
    identidad = usuarios.docente.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await calificar()).status, 404);
    identidad = usuarios.responsable.cognito_sub;
  });

  await t.test("Valida parametros, autenticacion y metodo", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "invalido")).status, 400);
    assert.equal((await consultar(curso, tarea, "?despues=invalido")).status, 400);
    const url = `${base}/api/tareas/cursos/${curso}/${tarea}/entregas`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await calificar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await calificar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await calificar()).status, 403);
  });

  await t.test("Oculta errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
