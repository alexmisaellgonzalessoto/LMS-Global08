const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const { test } = require("node:test");
const { crearVerificador } = require("../src/autenticacion");
const { crearServidor } = require("../src/servidor");

test("El backend verifica los tokens antes de admitir solicitudes a la API", async (t) => {
  const configuracion = {
    COGNITO_USER_POOL_ID: "us-east-2_Pruebas",
    COGNITO_CLIENT_ID: "clientepruebas"
  };
  const claves = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const clavePublica = claves.publicKey.export({ format: "jwk" });
  const verificador = crearVerificador(configuracion);
  verificador.cacheJwks({ keys: [{ ...clavePublica, kid: "pruebas", use: "sig", alg: "RS256" }] });

  function crearToken(cambios = {}) {
    const ahora = Math.floor(Date.now() / 1000);
    const cabecera = Buffer.from(JSON.stringify({ alg: "RS256", kid: "pruebas" })).toString("base64url");
    const datos = Buffer.from(JSON.stringify({
      iss: "https://cognito-idp.us-east-2.amazonaws.com/us-east-2_Pruebas",
      sub: "usuario-pruebas",
      token_use: "access",
      client_id: "clientepruebas",
      iat: ahora,
      exp: ahora + 300,
      ...cambios
    })).toString("base64url");
    const contenido = `${cabecera}.${datos}`;
    return `${contenido}.${sign("RSA-SHA256", Buffer.from(contenido), claves.privateKey).toString("base64url")}`;
  }

  let rolesGuardados = ["docentes"];
  const servidor = crearServidor({ verificador, perfiles: {
    obtener: async (token, usuarioId) => {
      assert.equal(usuarioId, "usuario-pruebas");
      assert.ok(token);
      return { id: usuarioId, roles: rolesGuardados };
    }
  } });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;

  async function solicitar(token) {
    return fetch(`${base}/api/inexistente`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {}
    });
  }

  await t.test("La comprobacion de salud no requiere un token", async () => {
    assert.equal((await fetch(`${base}/salud`)).status, 200);
  });

  await t.test("Rechaza una solicitud sin token", async () => {
    assert.equal((await solicitar()).status, 401);
  });

  await t.test("Rechaza un token malformado", async () => {
    assert.equal((await solicitar("invalido")).status, 401);
  });

  await t.test("Rechaza un token vencido", async () => {
    assert.equal((await solicitar(crearToken({ exp: 1 }))).status, 401);
  });

  await t.test("Rechaza un token emitido para otro cliente", async () => {
    assert.equal((await solicitar(crearToken({ client_id: "otrocliente" }))).status, 401);
  });

  await t.test("Rechaza un token de identidad utilizado como token de acceso", async () => {
    assert.equal((await solicitar(crearToken({ token_use: "id", aud: "clientepruebas" }))).status, 401);
  });

  await t.test("Rechaza un token cuya firma no corresponde al contenido", async () => {
    const partes = crearToken().split(".");
    const datos = JSON.parse(Buffer.from(partes[1], "base64url").toString());
    partes[1] = Buffer.from(JSON.stringify({ ...datos, sub: "usuario-alterado" })).toString("base64url");
    assert.equal((await solicitar(partes.join("."))).status, 401);
  });

  await t.test("Un token valido llega al enrutador sin habilitar rutas inexistentes", async () => {
    assert.equal((await solicitar(crearToken())).status, 404);
  });

  await t.test("El perfil usa la identidad firmada e ignora identidades enviadas por el cliente", async () => {
    const token = crearToken({ "cognito:groups": ["docentes", "docentes", "grupo_desconocido"] });
    const respuesta = await fetch(`${base}/api/usuarios/perfil?usuario=otro`, {
      headers: { Authorization: `Bearer ${token}`, "X-Usuario-Id": "otro" }
    });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), { usuario: { id: "usuario-pruebas", roles: ["docentes"] } });
  });

  await t.test("El perfil requiere autenticacion", async () => {
    assert.equal((await fetch(`${base}/api/usuarios/perfil`)).status, 401);
  });

  await t.test("El perfil devuelve los roles guardados aunque el token no tenga grupos", async () => {
    rolesGuardados = [];
    const respuesta = await fetch(`${base}/api/usuarios/perfil`, {
      headers: { Authorization: `Bearer ${crearToken()}` }
    });
    assert.equal(respuesta.status, 200);
    assert.deepEqual(await respuesta.json(), { usuario: { id: "usuario-pruebas", roles: [] } });
  });

  await t.test("El perfil rechaza metodos diferentes de GET y PATCH", async () => {
    const respuesta = await fetch(`${base}/api/usuarios/perfil`, {
      method: "POST",
      headers: { Authorization: `Bearer ${crearToken()}` }
    });
    assert.equal(respuesta.status, 405);
    assert.equal(respuesta.headers.get("allow"), "GET, PATCH");
  });
});

test("La ausencia de configuracion de Cognito no permite omitir la autenticacion", async (t) => {
  assert.equal(crearVerificador({}), null);
  const servidor = crearServidor({ verificador: null });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const respuesta = await fetch(`http://127.0.0.1:${servidor.address().port}/api/usuarios`, {
    headers: { Authorization: "Bearer sinconfiguracion" }
  });
  assert.equal(respuesta.status, 503);
});
