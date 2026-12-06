import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { test } from "node:test";
import { crearSesionCognito, ErrorSesion } from "../src/sesion_cognito.js";

function contexto(cambios = {}) {
  const datos = new Map();
  const almacen = {
    getItem: clave => datos.get(clave) ?? null,
    setItem: (clave, valor) => datos.set(clave, valor),
    removeItem: clave => datos.delete(clave)
  };
  let ahora = 1800000000000;
  const solicitudes = [];
  const configuracion = {
    accesoBase: "https://lms-global08-pruebas.auth.us-east-2.amazoncognito.com",
    clienteId: "cliente123", origen: "https://campus.ejemplo.com", almacen,
    criptografia: webcrypto, reloj: () => ahora,
    solicitar: async (url, opciones) => {
      solicitudes.push({ url, opciones });
      return Response.json({ token_type: "Bearer", access_token: "token-de-acceso", expires_in: 900, refresh_token: "no-conservar", id_token: "no-conservar" });
    },
    ...cambios
  };
  const sesion = crearSesionCognito(configuracion);
  return { sesion, configuracion, almacen, datos, solicitudes, avanzar: tiempo => { ahora += tiempo; } };
}

async function preparar(ctx) {
  const autorizacion = new URL(await ctx.sesion.iniciarAcceso());
  const retorno = new URL(autorizacion.searchParams.get("redirect_uri"));
  retorno.search = new URLSearchParams({ code: "codigo-de-prueba", state: autorizacion.searchParams.get("state") }).toString();
  return { autorizacion, retorno };
}

test("Genera un desafio S256 verificable y no revela el verificador en la URL", async () => {
  const ctx = contexto();
  const { autorizacion } = await preparar(ctx);
  const pendiente = JSON.parse([...ctx.datos.values()][0]);
  assert.equal(autorizacion.origin, ctx.configuracion.accesoBase);
  assert.equal(autorizacion.pathname, "/oauth2/authorize");
  assert.equal(autorizacion.searchParams.get("response_type"), "code");
  assert.equal(autorizacion.searchParams.get("client_id"), "cliente123");
  assert.equal(autorizacion.searchParams.get("code_challenge_method"), "S256");
  assert.equal(autorizacion.searchParams.get("code_challenge"), createHash("sha256").update(pendiente.verificador).digest("base64url"));
  assert.ok(autorizacion.searchParams.get("scope").includes("aws.cognito.signin.user.admin"));
  assert.ok(!autorizacion.href.includes(pendiente.verificador));
  assert.deepEqual(Object.keys(pendiente).sort(), ["creadoEn", "estado", "verificador"]);
  const siguiente = new URL(await ctx.sesion.iniciarAcceso());
  assert.notEqual(siguiente.searchParams.get("state"), autorizacion.searchParams.get("state"));
  assert.equal(ctx.datos.size, 1);
});

test("Completa el retorno tras recargar la pagina y conserva solo el token en memoria", async () => {
  const ctx = contexto();
  const { retorno } = await preparar(ctx);
  const pendiente = JSON.parse([...ctx.datos.values()][0]);
  const recargada = crearSesionCognito(ctx.configuracion);
  assert.equal(recargada.obtenerToken(), null);
  assert.deepEqual(await recargada.completarAcceso(retorno.href), { autenticada: true, venceEn: 1800000900000 });
  assert.equal(recargada.obtenerToken(), "token-de-acceso");
  assert.equal(ctx.datos.size, 0);
  const { url, opciones } = ctx.solicitudes[0];
  assert.equal(url, `${ctx.configuracion.accesoBase}/oauth2/token`);
  const cuerpo = new URLSearchParams(opciones.body);
  assert.equal(cuerpo.get("code_verifier"), pendiente.verificador);
  assert.equal(cuerpo.get("grant_type"), "authorization_code");
  assert.equal(cuerpo.get("redirect_uri"), "https://campus.ejemplo.com/acceso/retorno");
  assert.equal(cuerpo.get("client_secret"), null);
  assert.equal(opciones.credentials, "omit");
  assert.equal(opciones.redirect, "error");
  assert.equal(opciones.cache, "no-store");
});

test("Rechaza la reutilizacion del retorno sin repetir el intercambio", async () => {
  const ctx = contexto();
  const { retorno } = await preparar(ctx);
  await ctx.sesion.completarAcceso(retorno.href);
  await assert.rejects(ctx.sesion.completarAcceso(retorno.href), ErrorSesion);
  assert.equal(ctx.solicitudes.length, 1);
});

test("Rechaza estados ajenos, origenes distintos y parametros duplicados antes de enviar el codigo", async () => {
  const cambios = [
    url => url.searchParams.set("state", "otro-estado"),
    url => { url.hostname = "otro.ejemplo.com"; },
    url => { url.pathname = "/otra-ruta"; },
    url => { url.hash = "dato"; },
    url => url.searchParams.append("code", "otro-codigo"),
    url => url.searchParams.append("state", url.searchParams.get("state")),
    url => url.searchParams.delete("code")
  ];
  for (const cambiar of cambios) {
    const ctx = contexto();
    const { retorno } = await preparar(ctx);
    cambiar(retorno);
    await assert.rejects(ctx.sesion.completarAcceso(retorno.href), ErrorSesion);
    assert.equal(ctx.solicitudes.length, 0);
    assert.equal(ctx.datos.size, 0);
  }
});

test("Rechaza solicitudes vencidas y registros temporales alterados", async () => {
  for (const cambiar of [
    ctx => ctx.avanzar(600001),
    ctx => ctx.avanzar(-1),
    ctx => ctx.datos.set([...ctx.datos.keys()][0], "{invalido"),
    ctx => {
      const clave = [...ctx.datos.keys()][0];
      const pendiente = JSON.parse(ctx.datos.get(clave));
      pendiente.verificador = "corto";
      ctx.datos.set(clave, JSON.stringify(pendiente));
    }
  ]) {
    const ctx = contexto();
    const { retorno } = await preparar(ctx);
    cambiar(ctx);
    await assert.rejects(ctx.sesion.completarAcceso(retorno.href), ErrorSesion);
    assert.equal(ctx.solicitudes.length, 0);
  }
});

test("No expone las descripciones de error de Cognito", async () => {
  const ctx = contexto();
  const { retorno } = await preparar(ctx);
  retorno.searchParams.delete("code");
  retorno.searchParams.set("error", "access_denied");
  retorno.searchParams.set("error_description", "dato-privado");
  await assert.rejects(ctx.sesion.completarAcceso(retorno.href), error => error instanceof ErrorSesion && !error.message.includes("dato-privado"));
  assert.equal(ctx.solicitudes.length, 0);
});

test("Rechaza respuestas fallidas, tokens invalidos y errores de red sin crear una sesion", async () => {
  for (const solicitar of [
    async () => { throw new Error("credencial-privada"); },
    async () => new Response("credencial-privada", { status: 400 }),
    async () => new Response("<html>error</html>"),
    async () => Response.json({ token_type: "Bearer", access_token: "invalido\n", expires_in: 900 }),
    async () => Response.json({ token_type: "otro", access_token: "token", expires_in: 900 }),
    async () => Response.json({ token_type: "Bearer", access_token: "token", expires_in: 999999 })
  ]) {
    const ctx = contexto({ solicitar });
    const { retorno } = await preparar(ctx);
    await assert.rejects(ctx.sesion.completarAcceso(retorno.href), error => error instanceof ErrorSesion && !error.message.includes("credencial-privada"));
    assert.equal(ctx.sesion.obtenerToken(), null);
    assert.equal(ctx.datos.size, 0);
  }
});

test("Deja de entregar el token antes de su vencimiento", async () => {
  const ctx = contexto();
  const { retorno } = await preparar(ctx);
  await ctx.sesion.completarAcceso(retorno.href);
  ctx.avanzar(869999);
  assert.equal(ctx.sesion.obtenerToken(), "token-de-acceso");
  ctx.avanzar(1);
  assert.equal(ctx.sesion.obtenerToken(), null);
});

test("Cerrar la sesion limpia el acceso y devuelve la salida de Cognito", async () => {
  const ctx = contexto();
  const { retorno } = await preparar(ctx);
  await ctx.sesion.completarAcceso(retorno.href);
  const salida = new URL(ctx.sesion.cerrarSesion());
  assert.equal(ctx.sesion.obtenerToken(), null);
  assert.equal(ctx.datos.size, 0);
  assert.equal(salida.pathname, "/logout");
  assert.equal(salida.searchParams.get("logout_uri"), "https://campus.ejemplo.com/");
  assert.equal(salida.searchParams.get("client_id"), "cliente123");
});

test("Una respuesta tardia no restablece una sesion cerrada", async () => {
  let responder;
  const ctx = contexto({ solicitar: () => new Promise(resolve => { responder = resolve; }) });
  const { retorno } = await preparar(ctx);
  const pendiente = ctx.sesion.completarAcceso(retorno.href);
  ctx.sesion.cerrarSesion();
  responder(Response.json({ token_type: "Bearer", access_token: "token-tardio", expires_in: 900 }));
  await assert.rejects(pendiente, ErrorSesion);
  assert.equal(ctx.sesion.obtenerToken(), null);
});

test("Rechaza configuraciones ajenas a us-east-2 y permite HTTP local solo de forma explicita", () => {
  const base = contexto().configuracion;
  for (const cambios of [
    { accesoBase: "https://otro.ejemplo.com" },
    { accesoBase: base.accesoBase.replace("us-east-2", "us-east-1") },
    { accesoBase: `${base.accesoBase}/otra-ruta` },
    { origen: "https://campus.ejemplo.com/otra-ruta" },
    { origen: "http://localhost:5173" },
    { clienteId: "cliente con espacios" },
    { almacen: null }, { criptografia: null }
  ]) assert.throws(() => crearSesionCognito({ ...base, ...cambios }), ErrorSesion);
  assert.doesNotThrow(() => crearSesionCognito({ ...base, origen: "http://localhost:5173", permitirLocal: true }));
});
