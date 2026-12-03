const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioPerfiles } = require("../src/servicio_perfiles");

test("La asignacion de roles academicos respeta permisos, institucion y transacciones", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  async function crearUsuario(institucion, nombre, rol) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $3) RETURNING id, cognito_sub", [institucion, `${nombre}@prueba.invalid`, nombre])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuario.id, rol]);
    return usuario;
  }
  const actor = await crearUsuario(institucionA, "responsable", "responsables_institucion");
  const destino = await crearUsuario(institucionA, "alumno", "estudiantes");
  const administrador = await crearUsuario(institucionA, "administrador", "administradores");
  const ajeno = await crearUsuario(institucionB, "ajeno", "estudiantes");
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = actor.cognito_sub;
  let fallarInsercion = false;
  const perfiles = crearServicioPerfiles({
    resolverInstitucion: async () => institucionA,
    abrirPool: () => ({ connect: async () => ({
      query: (sql, parametros) => {
        if (fallarInsercion && sql.startsWith("INSERT INTO usuarios_roles")) throw new Error("detalle interno");
        return datos.query(sql, parametros);
      }, release: () => {}
    }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, perfiles });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "Content-Type": "application/json", "X-Institucion-Id": institucionB };
  const cambiar = (id, roles) => fetch(`${base}/api/usuarios/${id}/roles`, { method: "PUT", headers, body: JSON.stringify({ roles }) });
  const cambiarEstado = (id, activo) => fetch(`${base}/api/usuarios/${id}/estado`, { method: "PUT", headers, body: JSON.stringify({ activo }) });

  await t.test("Asigna, reemplaza y retira los roles academicos", async () => {
    for (const roles of [["docentes", "estudiantes"], ["docentes"], [], ["estudiantes"]]) {
      const respuesta = await cambiar(destino.id, roles);
      assert.equal(respuesta.status, 200);
      assert.deepEqual((await respuesta.json()).usuario, { id: destino.id, roles });
    }
  });

  await t.test("Rechaza roles privilegiados, duplicados, campos adicionales y usuarios invalidos", async () => {
    for (const roles of [["administradores"], ["responsables_institucion"], ["docentes", "docentes"], "docentes", null]) {
      assert.equal((await cambiar(destino.id, roles)).status, 400);
    }
    assert.equal((await cambiar("invalido", [])).status, 400);
    assert.equal((await fetch(`${base}/api/usuarios/${destino.id}/roles`, { method: "PUT", headers, body: JSON.stringify({ roles: [], institucion_id: institucionB }) })).status, 400);
  });

  await t.test("Protege cuentas administrativas, roles propios y usuarios ajenos", async () => {
    assert.equal((await cambiar(actor.id.toUpperCase(), [])).status, 403);
    assert.equal((await cambiar(administrador.id, [])).status, 403);
    const ajenoRespuesta = await cambiar(ajeno.id, []);
    const inexistente = await cambiar("00000000-0000-4000-8000-000000000099", []);
    assert.equal(ajenoRespuesta.status, 404);
    assert.equal(inexistente.status, 404);
    assert.deepEqual(await ajenoRespuesta.json(), await inexistente.json());
  });

  await t.test("Revierte la eliminacion de roles si falla su reemplazo", async () => {
    fallarInsercion = true;
    const respuesta = await cambiar(destino.id, ["docentes"]);
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle interno"));
    fallarInsercion = false;
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT rol FROM usuarios_roles WHERE usuario_id = $1", [destino.id])).rows, [{ rol: "estudiantes" }]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Desactiva y reactiva el acceso del usuario sin borrar sus datos ni sus roles", async () => {
    const respuesta = await cambiarEstado(destino.id, false);
    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), { usuario: { id: destino.id, activo: false } });
    identidad = destino.cognito_sub;
    const perfil = () => fetch(`${base}/api/usuarios/perfil`, { headers });
    assert.equal((await perfil()).status, 403);
    assert.equal((await fetch(`${base}/api/usuarios/perfil`, { method: "PATCH", headers, body: '{"nombre":"Intento"}' })).status, 403);
    identidad = actor.cognito_sub;
    assert.equal((await cambiarEstado(destino.id, true)).status, 200);
    identidad = destino.cognito_sub;
    const recuperado = await perfil();
    assert.equal(recuperado.status, 200);
    assert.deepEqual((await recuperado.json()).usuario.roles, ["estudiantes"]);
    identidad = actor.cognito_sub;
  });

  await t.test("Protege el estado propio, las cuentas administrativas y las instituciones ajenas", async () => {
    assert.equal((await cambiarEstado(actor.id, false)).status, 403);
    assert.equal((await cambiarEstado(administrador.id, false)).status, 403);
    assert.equal((await cambiarEstado(ajeno.id, false)).status, 404);
    assert.equal((await cambiarEstado("00000000-0000-4000-8000-000000000099", false)).status, 404);
    identidad = destino.cognito_sub;
    assert.equal((await cambiarEstado(actor.id, false)).status, 403);
    identidad = actor.cognito_sub;
  });

  await t.test("Valida el estado, el identificador, los campos y el metodo de la solicitud", async () => {
    for (const activo of ["false", null, 0, [], {}]) {
      assert.equal((await cambiarEstado(destino.id, activo)).status, 400);
    }
    assert.equal((await cambiarEstado("invalido", false)).status, 400);
    assert.equal((await fetch(`${base}/api/usuarios/${destino.id}/estado`, { method: "PUT", headers, body: '{"activo":false,"roles":[]}' })).status, 400);
    const metodo = await fetch(`${base}/api/usuarios/${destino.id}/estado`, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
    assert.equal((await fetch(`${base}/api/usuarios/${destino.id}/estado`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"activo":false}' })).status, 401);
  });

  await t.test("No acepta privilegios del token sin permiso guardado ni usuarios inactivos", async () => {
    identidad = destino.cognito_sub;
    assert.equal((await cambiar(administrador.id, [])).status, 403);
    identidad = actor.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [actor.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await cambiar(destino.id, [])).status, 403);
    assert.equal((await cambiarEstado(destino.id, false)).status, 403);
  });

  await t.test("Exige autenticacion y solo admite PUT en la ruta de roles", async () => {
    assert.equal((await fetch(`${base}/api/usuarios/${destino.id}/roles`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"roles":[]}' })).status, 401);
    const respuesta = await fetch(`${base}/api/usuarios/${destino.id}/roles`, { headers });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "PUT");
  });
});
