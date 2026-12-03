const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioPerfiles } = require("../src/servicio_perfiles");
const { crearResolverInstitucion } = require("../src/institucion_cognito");

test("La API consulta PostgreSQL con la institucion confirmada por Cognito", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucion = "00000000-0000-4000-8000-000000000001";
  const usuario = "00000000-0000-4000-8000-000000000011";
  const sub = "00000000-0000-4000-8000-000000000021";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A')", [institucion]);
  await datos.query("INSERT INTO usuarios (institucion_id, id, cognito_sub, correo, nombre) VALUES ($1, $2, $3, 'docente@a.invalid', 'Docente')", [institucion, usuario, sub]);
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucion, usuario]);
  await datos.exec("SET ROLE lms_aplicacion");
  let llamadas = 0;
  const perfiles = crearServicioPerfiles({
    resolverInstitucion: crearResolverInstitucion({ consultar: async (url, opciones) => {
      llamadas++;
      assert.deepEqual(JSON.parse(opciones.body), { AccessToken: "token-prueba" });
      return { ok: true, json: async () => ({ UserAttributes: [
        { Name: "sub", Value: sub }, { Name: "custom:institucion_id", Value: institucion }
      ] }) };
    } }),
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub, "cognito:groups": ["administradores"] }) }, perfiles });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const respuesta = await fetch(`${base}/api/usuarios/perfil?institucion=otra&usuario=otro`, {
    headers: { Authorization: "Bearer token-prueba", "X-Institucion-Id": "otra", "X-Usuario-Id": "otro" }
  });
  assert.equal(respuesta.status, 200);
  assert.deepEqual(await respuesta.json(), { usuario: { id: usuario, institucion_id: institucion,
    correo: "docente@a.invalid", nombre: "Docente", roles: ["docentes"] } });
  assert.equal(llamadas, 1);
  assert.equal((await datos.query("SELECT id FROM usuarios")).rows.length, 0);
  await datos.exec("RESET ROLE; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
  assert.equal((await fetch(`${base}/api/usuarios/perfil`, { headers: { Authorization: "Bearer token-prueba" } })).status, 403);
});

test("La API contiene los errores y rechaza perfiles ausentes", async (t) => {
  let fallo;
  let consultas = 0;
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: "usuario" }) }, perfiles: {
    obtener: async () => { consultas++; if (fallo) throw fallo; return null; }
  } });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  assert.equal((await fetch(`${base}/api/usuarios/perfil`)).status, 401);
  assert.equal((await fetch(`${base}/salud`)).status, 200);
  assert.equal(consultas, 0);
  for (const [estado, esperado] of [[null, 403], [401, 401], [403, 403], [503, 503], [500, 503]]) {
    fallo = estado && Object.assign(new Error("credencial privada"), { estado });
    const respuesta = await fetch(`${base}/api/usuarios/perfil`, { headers: { Authorization: "Bearer prueba" } });
    assert.equal(respuesta.status, esperado);
    assert.ok(!(await respuesta.text()).includes("credencial privada"));
  }
});
