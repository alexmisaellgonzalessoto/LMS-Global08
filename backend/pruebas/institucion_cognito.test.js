const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearResolverInstitucion } = require("../src/institucion_cognito");

const usuario = "00000000-0000-4000-8000-000000000011";
const institucion = "00000000-0000-4000-8000-000000000001";
const atributos = [
  { Name: "sub", Value: usuario },
  { Name: "custom:institucion_id", Value: institucion }
];

test("Consulta Cognito en Ohio con el token y valida la identidad devuelta", async () => {
  const resolver = crearResolverInstitucion({ consultar: async (url, opciones) => {
    assert.equal(url, "https://cognito-idp.us-east-2.amazonaws.com/");
    assert.equal(opciones.method, "POST");
    assert.equal(opciones.headers["X-Amz-Target"], "AWSCognitoIdentityProviderService.GetUser");
    assert.deepEqual(JSON.parse(opciones.body), { AccessToken: "token-prueba" });
    assert.equal(opciones.redirect, "error");
    assert.ok(opciones.signal instanceof AbortSignal);
    return { ok: true, json: async () => ({ UserAttributes: atributos }) };
  } });
  assert.equal(await resolver("token-prueba", usuario), institucion);
});

test("Rechaza instituciones ausentes, invalidas, duplicadas e identidades diferentes", async () => {
  for (const lista of [[], [atributos[0]], [atributos[0], { Name: "custom:institucion_id", Value: "otra" }],
    [...atributos, atributos[1]], [...atributos, atributos[0]], [{ Name: "sub", Value: "otro" }, atributos[1]]]) {
    const resolver = crearResolverInstitucion({ consultar: async () => ({ ok: true, json: async () => ({ UserAttributes: lista }) }) });
    await assert.rejects(resolver("token-prueba", usuario), error => error.estado === 403);
  }
});

test("Distingue una sesion rechazada de una indisponibilidad sin exponer datos remotos", async () => {
  for (const [tipo, estado] of [["NotAuthorizedException", 401], ["TooManyRequestsException", 503], ["InternalErrorException", 503]]) {
    const resolver = crearResolverInstitucion({ consultar: async () => ({ ok: false, json: async () => ({ __type: tipo, message: "dato privado remoto" }) }) });
    await assert.rejects(resolver("token-prueba", usuario), error => error.estado === estado && !error.message.includes("dato privado"));
  }
});

test("Los fallos de red o de respuesta impiden continuar", async () => {
  for (const consultar of [async () => { throw new Error("token-prueba"); }, async () => ({ ok: true, json: async () => { throw new Error("JSON invalido"); } })]) {
    await assert.rejects(crearResolverInstitucion({ consultar })("token-prueba", usuario), error => error.estado === 503 && !error.message.includes("token-prueba"));
  }
});

test("No consulta Cognito cuando falta la identidad autenticada", async () => {
  const resolver = crearResolverInstitucion({ consultar: () => { throw new Error("No debe consultarse"); } });
  await assert.rejects(resolver("", usuario), error => error.estado === 401);
  await assert.rejects(resolver("token-prueba", ""), error => error.estado === 401);
});
