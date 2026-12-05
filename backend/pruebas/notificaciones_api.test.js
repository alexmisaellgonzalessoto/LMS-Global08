const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioNotificaciones } = require("../src/servicio_notificaciones");

test("Cada usuario consulta exclusivamente sus avisos con paginacion por fecha", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const usuarios = {};
  for (const [nombre, entidad, rol] of [["alumno", institucion, "estudiantes"], ["otro", institucion, "docentes"], ["administrador", institucion, "administradores"], ["ajeno", otraInstitucion, "estudiantes"]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [entidad, `${nombre}@prueba.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [entidad, usuarios[nombre].id, rol]);
  }
  await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje, creada_en) SELECT $1, $2, gen_random_uuid(), 'Aviso ' || n, 'Contenido del aviso', '2026-12-01T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 second' FROM generate_series(1, 55) n", [institucion, usuarios.alumno.id]);
  const ajenas = [];
  for (const [entidad, usuario] of [[institucion, usuarios.otro], [otraInstitucion, usuarios.ajeno]]) ajenas.push((await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, gen_random_uuid(), 'Otro aviso', 'Contenido privado') RETURNING id", [entidad, usuario.id])).rows[0].id);
  const esperadas = (await datos.query("SELECT id FROM notificaciones WHERE destinatario_id = $1 ORDER BY creada_en DESC, id DESC", [usuarios.alumno.id])).rows.map(fila => fila.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  let entidad = institucion;
  let fallo = false;
  const notificaciones = crearServicioNotificaciones({
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return entidad; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, notificaciones });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}/api/notificaciones`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": otraInstitucion };
  const consultar = (sufijo = "") => fetch(`${base}${sufijo}`, { headers });
  const marcar = (id = esperadas[0], contenido = {}) => fetch(`${base}/${id}/lectura`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });

  await t.test("Pagina de mas reciente a mas antiguo sin omitir fechas empatadas", async () => {
    const respuesta = await consultar();
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get("cache-control"), "no-store");
    const primera = await respuesta.json();
    const segunda = await (await consultar(`?despues=${primera.siguiente}`)).json();
    assert.equal(primera.notificaciones.length, 50);
    assert.equal(segunda.notificaciones.length, 5);
    assert.equal(segunda.siguiente, null);
    const todas = [...primera.notificaciones, ...segunda.notificaciones];
    assert.deepEqual(todas.map(fila => fila.id), esperadas);
    assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
    for (const fila of todas) assert.deepEqual(Object.keys(fila).sort(), ["creada_en", "id", "leida_en", "mensaje", "titulo"]);
  });

  await t.test("Registra la primera lectura y repetir conserva la fecha y el contenido", async () => {
    const antes = (await (await consultar()).json()).notificaciones[0];
    assert.equal(antes.leida_en, null);
    const respuesta = await marcar();
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get("cache-control"), "no-store");
    const leida = await respuesta.json();
    assert.ok(leida.leida_en);
    assert.ok(Date.parse(leida.leida_en) >= Date.parse(leida.creada_en));
    assert.deepEqual({ ...leida, leida_en: null }, antes);
    const repetida = await marcar();
    assert.equal(repetida.status, 200);
    assert.deepEqual(await repetida.json(), leida);
    assert.deepEqual((await (await consultar()).json()).notificaciones[0], leida);
  });

  await t.test("No marca avisos de otros usuarios, instituciones ni identificadores inexistentes", async () => {
    for (const id of [...ajenas, "00000000-0000-4000-8000-000000000099"]) assert.equal((await marcar(id)).status, 404);
    identidad = usuarios.administrador.cognito_sub;
    assert.equal((await marcar()).status, 404);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("La lectura exige un objeto vacio, identidad autenticada y metodo PUT", async () => {
    assert.equal((await marcar("invalido")).status, 400);
    for (const contenido of [null, [], "texto", { leida_en: null }, { leida_en: "2026-12-01T00:00:00Z" }, { destinatario_id: usuarios.otro.id }, { institucion_id: otraInstitucion }, { titulo: "Alterado" }]) assert.equal((await marcar(esperadas[0], contenido)).status, 400);
    const direccion = `${base}/${esperadas[0]}/lectura`;
    assert.equal((await fetch(direccion, { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
    assert.equal((await fetch(direccion, { method: "PUT", headers, body: "{}" })).status, 415);
    const cabeceras = { ...headers, "Content-Type": "application/json" };
    assert.equal((await fetch(direccion, { method: "PUT", headers: cabeceras, body: "{" })).status, 400);
    assert.equal((await fetch(direccion, { method: "PUT", headers: cabeceras, body: JSON.stringify({ texto: "x".repeat(5000) }) })).status, 413);
    const metodo = await fetch(direccion, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
  });

  await t.test("Rechaza cursores de otros usuarios, instituciones o con formato invalido", async () => {
    for (const cursor of [...ajenas, "invalido", ""]) assert.equal((await consultar(`?despues=${cursor}`)).status, 400);
  });

  await t.test("Ni el administrador ve avisos de otros usuarios y una bandeja vacia es valida", async () => {
    identidad = usuarios.administrador.cognito_sub;
    assert.deepEqual(await (await consultar()).json(), { notificaciones: [], siguiente: null });
    identidad = usuarios.otro.cognito_sub;
    const propia = await (await consultar()).json();
    assert.deepEqual(propia.notificaciones.map(fila => fila.id), [ajenas[0]]);
    identidad = usuarios.ajeno.cognito_sub;
    entidad = otraInstitucion;
    const otra = await (await consultar()).json();
    assert.deepEqual(otra.notificaciones.map(fila => fila.id), [ajenas[1]]);
    entidad = institucion;
    assert.equal((await consultar()).status, 403);
    assert.equal((await marcar(ajenas[1])).status, 403);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("Exige autenticacion y GET sin aceptar identidad desde la consulta", async () => {
    assert.equal((await fetch(base)).status, 401);
    const metodo = await fetch(base, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
    const propia = await (await consultar(`?destinatario_id=${usuarios.otro.id}&institucion_id=${otraInstitucion}`)).json();
    assert.deepEqual(propia.notificaciones.map(fila => fila.id), esperadas.slice(0, 50));
  });

  await t.test("Rechaza usuarios sin roles e identidades desconocidas aunque el token indique administrador", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await marcar()).status, 403);
    identidad = "00000000-0000-4000-8000-000000000099";
    assert.equal((await consultar()).status, 403);
    assert.equal((await marcar()).status, 403);
    identidad = usuarios.otro.cognito_sub;
  });

  await t.test("Bloquea usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await marcar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await marcar()).status, 403);
  });

  await t.test("Oculta detalles internos cuando falla el servicio", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const lectura = await marcar();
    assert.equal(lectura.status, 503);
    assert.ok(!(await lectura.text()).includes("detalle privado"));
  });
});
