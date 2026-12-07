import assert from "node:assert/strict";
import { test } from "node:test";
import { crearClienteApi, ErrorApi } from "../src/cliente_api.js";

const id = "00000000-0000-4000-8000-000000000001";
const configuracion = { urlBase: "https://api.ejemplo.com/desarrollo/", obtenerToken: async () => "acceso-prueba" };
const json = datos => new Response(JSON.stringify(datos), { headers: { "content-type": "application/json; charset=utf-8" } });

test("Conserva la etapa de la API y envia el token solo en la cabecera", async () => {
  const peticiones = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async (url, opciones) => {
    peticiones.push({ url, opciones });
    return json({ usuario: { nombre: "Estudiante" } });
  } });
  assert.deepEqual(await cliente.obtenerPerfil(), { usuario: { nombre: "Estudiante" } });
  assert.equal(peticiones[0].url, "https://api.ejemplo.com/desarrollo/api/usuarios/perfil");
  assert.equal(peticiones[0].opciones.headers.Authorization, "Bearer acceso-prueba");
  assert.equal(peticiones[0].opciones.credentials, "omit");
  assert.equal(peticiones[0].opciones.cache, "no-store");
  assert.equal(peticiones[0].opciones.redirect, "error");
  assert.ok(peticiones[0].opciones.signal instanceof AbortSignal);
  assert.ok(!peticiones[0].url.includes("acceso-prueba"));
});

test("Consulta cursos y clases usando las rutas y cursores del backend", async () => {
  const rutas = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async url => { rutas.push(url); return json({}); } });
  await cliente.listarCursos(id);
  await cliente.listarClases(id, id);
  assert.equal(rutas[0], `https://api.ejemplo.com/desarrollo/api/academico/cursos?despues=${id}`);
  assert.equal(rutas[1], `https://api.ejemplo.com/desarrollo/api/academico/cursos/${id}/clases?despues=${id}`);
});

test("Consulta las tareas del curso y valida los identificadores antes de enviar el token", async () => {
  const rutas = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async url => { rutas.push(url); return json({ tareas: [], siguiente: null }); } });
  assert.deepEqual(await cliente.listarTareas(id, id), { tareas: [], siguiente: null });
  assert.equal(rutas[0], `https://api.ejemplo.com/desarrollo/api/tareas/cursos/${id}?despues=${id}`);
  await assert.rejects(cliente.listarTareas("../otro"), error => error.estado === 400);
  await assert.rejects(cliente.listarTareas(id, "../otro"), error => error.estado === 400);
  assert.equal(rutas.length, 1);
});

test("Consulta y envia la entrega propia con GET y PUT sin incluir identidades en el cuerpo", async () => {
  const peticiones = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async (url, opciones) => { peticiones.push({ url, opciones }); return json({ entrega: { id } }); } });
  await cliente.consultarEntrega(id, id);
  await cliente.guardarEntrega(id, id, "�".repeat(20000));
  assert.equal(peticiones[0].url, `https://api.ejemplo.com/desarrollo/api/tareas/cursos/${id}/${id}/mi-entrega`);
  assert.equal(peticiones[0].opciones.method, "GET");
  assert.equal(peticiones[1].opciones.method, "PUT");
  assert.equal(peticiones[1].opciones.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(peticiones[1].opciones.body), { contenido: "�".repeat(20000) });
  assert.equal(peticiones[1].opciones.headers.Authorization, "Bearer acceso-prueba");
});

test("No envia entregas invalidas ni reintenta automaticamente un fallo de red", async () => {
  let envios = 0;
  const cliente = crearClienteApi({ ...configuracion, solicitar: async () => { envios++; throw new Error("credencial-privada"); } });
  for (const contenido of ["", "   ", "a".repeat(20001), null]) {
    await assert.rejects(cliente.guardarEntrega(id, id, contenido), error => error.estado === 400);
  }
  await assert.rejects(cliente.consultarEntrega(id, "invalido"), error => error.estado === 400);
  assert.equal(envios, 0);
  await assert.rejects(cliente.guardarEntrega(id, id, "Respuesta"), error => error.estado === 0 && !error.message.includes("credencial-privada"));
  assert.equal(envios, 1);
});

test("Consulta la calificacion propia con GET y valida los identificadores antes de solicitarla", async () => {
  const peticiones = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async (url, opciones) => { peticiones.push({ url, opciones }); return json({ calificacion: { porcentaje: 90 } }); } });
  await cliente.consultarCalificacion(id, id);
  assert.equal(peticiones[0].url, `https://api.ejemplo.com/desarrollo/api/tareas/cursos/${id}/${id}/mi-calificacion`);
  assert.equal(peticiones[0].opciones.method, "GET");
  assert.equal(peticiones[0].opciones.body, undefined);
  await assert.rejects(cliente.consultarCalificacion(id, "invalido"), error => error.estado === 400);
  assert.equal(peticiones.length, 1);
});

test("Consulta los materiales y solicita una descarga sin enviar el token al almacenamiento", async () => {
  const peticiones = [];
  const cliente = crearClienteApi({ ...configuracion, solicitar: async (url, opciones) => { peticiones.push({ url, opciones }); return json({}); } });
  await cliente.listarMateriales(id, id);
  await cliente.descargarMaterial(id, id);
  assert.equal(peticiones[0].url, `https://api.ejemplo.com/desarrollo/api/archivos/cursos/${id}?despues=${id}`);
  assert.equal(peticiones[1].url, `https://api.ejemplo.com/desarrollo/api/archivos/cursos/${id}/${id}/descarga`);
  assert.equal(peticiones[1].opciones.method, "GET");
  assert.equal(peticiones[1].opciones.body, undefined);
  await assert.rejects(cliente.descargarMaterial(id, "invalido"), error => error.estado === 400);
  assert.equal(peticiones.length, 2);
});

test("Rechaza direcciones inseguras, credenciales y parametros en la configuracion", () => {
  for (const urlBase of [undefined, "no-es-url", "http://api.ejemplo.com", "https://usuario:clave@api.ejemplo.com", "https://api.ejemplo.com?token=privado", "https://api.ejemplo.com#dato"]) {
    assert.throws(() => crearClienteApi({ ...configuracion, urlBase }));
  }
  assert.throws(() => crearClienteApi({ ...configuracion, urlBase: "http://localhost:3000" }));
  assert.doesNotThrow(() => crearClienteApi({ ...configuracion, urlBase: "http://localhost:3000", permitirLocal: true }));
  assert.throws(() => crearClienteApi({ ...configuracion, urlBase: "http://otro-servidor:3000", permitirLocal: true }));
  for (const esperaMs of [0, 30001, "1000"]) assert.throws(() => crearClienteApi({ ...configuracion, esperaMs }));
});

test("No consulta la API sin token valido ni con identificadores invalidos", async () => {
  let solicitudes = 0;
  const solicitar = async () => { solicitudes++; return json({}); };
  for (const token of [null, "", "token\nprivado", "a".repeat(16385)]) {
    const cliente = crearClienteApi({ ...configuracion, solicitar, obtenerToken: async () => token });
    await assert.rejects(cliente.obtenerPerfil(), error => error.estado === 401);
  }
  const cliente = crearClienteApi({ ...configuracion, solicitar });
  await assert.rejects(cliente.listarCursos("../otro"), error => error.estado === 400);
  await assert.rejects(cliente.listarClases("../otro"), error => error.estado === 400);
  assert.equal(solicitudes, 0);
});

test("Obtiene un token nuevo para cada consulta", async () => {
  let renovaciones = 0;
  const tokens = [];
  const cliente = crearClienteApi({ ...configuracion, obtenerToken: async () => `token-${++renovaciones}`, solicitar: async (_url, opciones) => {
    tokens.push(opciones.headers.Authorization);
    return json({});
  } });
  await cliente.obtenerPerfil();
  await cliente.listarCursos();
  assert.deepEqual(tokens, ["Bearer token-1", "Bearer token-2"]);
});

test("Contiene los errores HTTP sin mostrar respuestas internas ni credenciales", async () => {
  for (const estado of [400, 401, 403, 404, 429, 500, 503]) {
    const cliente = crearClienteApi({ ...configuracion, solicitar: async () => new Response("credencial-privada", { status: estado }) });
    await assert.rejects(cliente.obtenerPerfil(), error => error instanceof ErrorApi && error.estado === estado && !error.message.includes("credencial-privada"));
  }
});

test("Contiene fallos de red, autenticacion y respuestas no validas", async () => {
  const red = crearClienteApi({ ...configuracion, solicitar: async () => { throw new Error("token-privado"); } });
  await assert.rejects(red.obtenerPerfil(), error => error.estado === 0 && !error.message.includes("token-privado"));
  const acceso = crearClienteApi({ ...configuracion, obtenerToken: async () => { throw new Error("credencial-privada"); } });
  await assert.rejects(acceso.obtenerPerfil(), error => error.estado === 401 && !error.message.includes("credencial-privada"));
  for (const respuesta of [new Response("<html>error</html>"), json([]), json(null), new Response("{invalido", { headers: { "content-type": "application/json" } })]) {
    const cliente = crearClienteApi({ ...configuracion, solicitar: async () => respuesta });
    await assert.rejects(cliente.obtenerPerfil(), error => error.estado === 502);
  }
});
