const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioArchivos } = require("../src/servicio_archivos");

test("El listado de materiales respeta inscripciones, instituciones y cargas pendientes", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "008_archivos_curso.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const rol of ["responsables_institucion", "docentes", "estudiantes"]) {
    usuarios[rol] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${rol}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuarios[rol].id, rol]);
  }
  const cursos = [];
  for (const [institucion, codigo] of [[institucionA, "MAT"], [institucionA, "VACIO"], [institucionB, "AJENO"]]) {
    cursos.push((await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, $2) RETURNING id", [institucion, codigo])).rows[0].id);
  }
  const [curso, cursoVacio, cursoAjeno] = cursos;
  for (const rol of ["docentes", "estudiantes"]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[rol].id, rol]);
  await datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes, estado, creado_en, disponible_en) SELECT $1, $2, $3, 'Material ' || n || '.pdf', 'application/pdf', 1024, 'disponible', '2026-12-01T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 second', '2026-12-01T16:00:00Z' FROM generate_series(1, 55) n", [institucionA, curso, usuarios.docentes.id]);
  const pendiente = (await datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Pendiente.pdf', 'application/pdf', 2048) RETURNING id", [institucionA, curso, usuarios.docentes.id])).rows[0].id;
  const esperados = (await datos.query("SELECT id FROM archivos_curso WHERE estado = 'disponible' ORDER BY creado_en, id")).rows.map(fila => fila.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.estudiantes.cognito_sub;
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
  const consultar = (id = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${id}${sufijo}`, { headers });

  await t.test("El estudiante pagina solo materiales disponibles sin exponer claves de S3", async () => {
    const primera = await consultar(curso, `?institucion_id=${institucionB}`);
    assert.equal(primera.status, 200);
    const a = await primera.json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.archivos.length, 50);
    assert.equal(b.archivos.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.archivos, ...b.archivos];
    assert.deepEqual(todas.map(fila => fila.id), esperados);
    assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
    for (const fila of todas) {
      assert.equal(fila.estado, "disponible");
      assert.equal(fila.tamano_bytes, "1024");
      assert.deepEqual(Object.keys(fila).sort(), ["creado_en", "disponible_en", "estado", "id", "nombre_original", "tamano_bytes", "tipo_contenido"]);
    }
    assert.equal((await consultar(curso, `?despues=${pendiente}`)).status, 400);
  });

  await t.test("Docentes asignados y responsables pueden revisar las cargas pendientes", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const a = await (await consultar()).json();
      const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
      assert.equal(a.archivos.length + b.archivos.length, 56);
      assert.ok([...a.archivos, ...b.archivos].some(fila => fila.id === pendiente && fila.estado === "pendiente"));
    }
    assert.deepEqual(await (await consultar(cursoVacio)).json(), { archivos: [], siguiente: null });
    assert.equal((await consultar(cursoAjeno)).status, 404);
  });

  await t.test("Exige inscripcion y el rol vigente aunque el token afirme administrar", async () => {
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await consultar(cursoVacio)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida autenticacion, metodo, identificadores y cursores", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "?despues=invalido")).status, 400);
    assert.equal((await consultar(cursoVacio, `?despues=${pendiente}`)).status, 400);
    const url = `${base}/api/archivos/cursos/${curso}`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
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
