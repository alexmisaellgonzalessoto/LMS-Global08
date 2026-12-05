const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioArchivos } = require("../src/servicio_archivos");

test("La revision docente muestra solo adjuntos confirmados de la entrega autorizada", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const [nombre, rol] of [["docente", "docentes"], ["responsable", "responsables_institucion"], ["alumno", "estudiantes"], ["otro", "estudiantes"]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${nombre}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuarios[nombre].id, rol]);
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionA])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica B') RETURNING id", [institucionB])).rows[0].id;
  for (const [nombre, rol] of [["docente", "docentes"], ["alumno", "estudiantes"]]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[nombre].id, rol]);
  const tareas = {};
  const entregas = {};
  for (const [nombre, publicada] of [["cerrada", true], ["vacia", true], ["borrador", false]]) {
    tareas[nombre] = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) VALUES ($1, $2, $3, $4, clock_timestamp() - interval '1 hour', $5) RETURNING id", [institucionA, curso, usuarios.docente.id, nombre, publicada])).rows[0].id;
    entregas[nombre] = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta') RETURNING id", [institucionA, tareas[nombre], usuarios.alumno.id])).rows[0].id;
  }
  const entregaOtro = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Otra respuesta') RETURNING id", [institucionA, tareas.cerrada, usuarios.otro.id])).rows[0].id;
  await datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes, estado, creado_en, disponible_en) SELECT $1, $2, $3, 'Respuesta ' || n || '.pdf', 'application/pdf', 1024, 'disponible', '2026-12-01T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 second', clock_timestamp() FROM generate_series(1, 55) n", [institucionA, entregas.cerrada, usuarios.alumno.id]);
  const pendiente = (await datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Pendiente.pdf', 'application/pdf', 1024) RETURNING id", [institucionA, entregas.cerrada, usuarios.alumno.id])).rows[0].id;
  const adjuntoOtro = (await datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes, estado, disponible_en) VALUES ($1, $2, $3, 'Otro.pdf', 'application/pdf', 1024, 'disponible', clock_timestamp()) RETURNING id", [institucionA, entregaOtro, usuarios.otro.id])).rows[0].id;
  const esperados = (await datos.query("SELECT id FROM archivos_entrega WHERE entrega_id = $1 AND estado = 'disponible' ORDER BY creado_en, id", [entregas.cerrada])).rows.map(fila => fila.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.docente.cognito_sub;
  let fallo = false;
  const archivos = crearServicioArchivos({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, archivos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (entrega = entregas.cerrada, tarea = tareas.cerrada, idCurso = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/entregas/${entrega}${sufijo}`, { headers });

  await t.test("El docente asignado pagina confirmados sin revelar pendientes ni claves de S3", async () => {
    const respuesta = await consultar();
    assert.equal(respuesta.status, 200);
    const a = await respuesta.json();
    const b = await (await consultar(entregas.cerrada, tareas.cerrada, curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.archivos.length, 50);
    assert.equal(b.archivos.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.archivos, ...b.archivos];
    assert.deepEqual(todas.map(fila => fila.id), esperados);
    assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
    for (const fila of todas) {
      assert.equal(fila.estado, "disponible");
      assert.deepEqual(Object.keys(fila).sort(), ["creado_en", "disponible_en", "estado", "id", "nombre_original", "tamano_bytes", "tipo_contenido"]);
    }
  });

  await t.test("El responsable conserva el acceso a entregas historicas y recibe listados vacios", async () => {
    identidad = usuarios.responsable.cognito_sub;
    assert.equal((await consultar()).status, 200);
    assert.deepEqual(await (await consultar(entregas.vacia, tareas.vacia)).json(), { archivos: [], siguiente: null });
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 200);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await consultar()).status, 200);
  });

  await t.test("No acepta cursores pendientes, de otras entregas o referencias mezcladas", async () => {
    for (const cursor of [pendiente, adjuntoOtro, "invalido"]) assert.equal((await consultar(entregas.cerrada, tareas.cerrada, curso, `?despues=${cursor}`)).status, 400);
    assert.equal((await consultar(entregas.cerrada, tareas.vacia)).status, 404);
    assert.equal((await consultar(entregas.borrador, tareas.borrador)).status, 404);
    assert.equal((await consultar(entregas.cerrada, tareas.cerrada, cursoAjeno)).status, 404);
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(entregas.cerrada, "invalido")).status, 400);
    assert.equal((await consultar(entregas.cerrada, tareas.cerrada, "invalido")).status, 400);
  });

  await t.test("Rechaza estudiantes y docentes sin asignacion o sin el rol vigente", async () => {
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await consultar(entregaOtro)).status, 403);
    identidad = usuarios.docente.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, curso, usuarios.docente.id]);
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucionA, usuarios.docente.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Exige autenticacion y GET para consultar los adjuntos", async () => {
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.cerrada}/entregas/${entregas.cerrada}`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Bloquea cursos, revisores e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
  });

  await t.test("Oculta los detalles de errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
  });
});
