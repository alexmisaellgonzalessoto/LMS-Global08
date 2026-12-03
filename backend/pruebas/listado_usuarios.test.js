const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioPerfiles } = require("../src/servicio_perfiles");

test("El listado pagina usuarios y comprueba permisos dentro de su institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) SELECT $1, gen_random_uuid(), 'usuario' || n || '@a.invalid', 'Usuario ' || n FROM generate_series(1, 55) AS n", [institucionA]);
  const actor = (await datos.query("SELECT id, cognito_sub FROM usuarios ORDER BY id LIMIT 1")).rows[0];
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'responsables_institucion')", [institucionA, actor.id]);
  const usuarioB = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'privado@b.invalid', 'Usuario B') RETURNING id", [institucionB])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = actor.cognito_sub;
  const perfiles = crearServicioPerfiles({
    resolverInstitucion: async () => institucionA,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, perfiles });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const consultar = (sufijo = "") => fetch(`${base}/api/usuarios${sufijo}`, { headers });

  await t.test("Devuelve paginas sin duplicados ni datos de otra institucion", async () => {
    const primera = await consultar(`?institucion=${institucionB}`);
    assert.equal(primera.status, 200);
    const paginaA = await primera.json();
    assert.equal(paginaA.usuarios.length, 50);
    assert.ok(paginaA.siguiente);
    const segunda = await consultar(`?despues=${paginaA.siguiente}`);
    const paginaB = await segunda.json();
    assert.equal(paginaB.usuarios.length, 5);
    assert.equal(paginaB.siguiente, null);
    const usuarios = [...paginaA.usuarios, ...paginaB.usuarios];
    assert.equal(new Set(usuarios.map(usuario => usuario.id)).size, 55);
    assert.ok(usuarios.every(usuario => usuario.correo.endsWith("@a.invalid")));
    assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 0);
  });

  await t.test("Rechaza cursores invalidos y metodos no permitidos", async () => {
    assert.equal((await consultar("?despues=invalido")).status, 400);
    assert.equal((await fetch(`${base}/api/usuarios`, { method: "POST", headers })).status, 405);
    assert.equal((await fetch(`${base}/api/usuarios`)).status, 401);
  });

  await t.test("Un responsable consulta el detalle y los roles de su institucion", async () => {
    const respuesta = await consultar(`/${actor.id}?institucion=${institucionB}`);
    assert.equal(respuesta.status, 200);
    const { usuario } = await respuesta.json();
    assert.equal(usuario.id, actor.id);
    assert.deepEqual(usuario.roles, ["responsables_institucion"]);
    assert.equal(usuario.activo, true);
    assert.ok(!Object.hasOwn(usuario, "cognito_sub"));
  });

  await t.test("No revela usuarios ajenos ni distingue sus identificadores de los inexistentes", async () => {
    const ajeno = await consultar(`/${usuarioB}`);
    const ausente = await consultar("/00000000-0000-4000-8000-000000000099");
    assert.equal(ajeno.status, 404);
    assert.equal(ausente.status, 404);
    assert.deepEqual(await ajeno.json(), await ausente.json());
    assert.equal((await consultar("/identificador-invalido")).status, 400);
    assert.equal((await fetch(`${base}/api/usuarios/${actor.id}`)).status, 401);
    const metodo = await fetch(`${base}/api/usuarios/${actor.id}`, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("No confia en grupos del token si el rol guardado no autoriza", async () => {
    await datos.exec("RESET ROLE; UPDATE usuarios_roles SET rol = 'docentes'; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultar(`/${actor.id}`)).status, 403);
  });

  await t.test("Rechaza usuarios inactivos e identidades de otra institucion", async () => {
    await datos.exec("RESET ROLE; UPDATE usuarios_roles SET rol = 'administradores'; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultar(`/${actor.id}`)).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true");
    identidad = (await datos.query("SELECT cognito_sub FROM usuarios WHERE institucion_id = $1", [institucionB])).rows[0].cognito_sub;
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultar(`/${actor.id}`)).status, 403);
    identidad = actor.cognito_sub;
    await datos.exec("RESET ROLE; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await consultar(`/${actor.id}`)).status, 403);
  });
});
