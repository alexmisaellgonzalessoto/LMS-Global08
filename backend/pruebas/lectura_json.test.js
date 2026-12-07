const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Readable } = require("node:stream");
const { leerJson } = require("../src/lectura_json");
const { atenderTareas } = require("../src/rutas_tareas");

function solicitud(contenido) {
  const entrada = Readable.from([Buffer.from(JSON.stringify(contenido))]);
  entrada.headers = { "content-type": "application/json" };
  entrada.method = "PUT";
  entrada.usuario = { id: "usuario-prueba" };
  entrada.tokenAcceso = "token-prueba";
  return entrada;
}

function respuesta() {
  return { estado: null, cuerpo: null, setHeader() {}, writeHead(estado) { this.estado = estado; }, end(cuerpo) { this.cuerpo = cuerpo; } };
}

test("Mantiene el limite de 4096 bytes cuando una ruta no pide otro limite", async () => {
  await assert.rejects(leerJson(solicitud({ contenido: "a".repeat(4096) })), error => error.estado === 413);
  assert.deepEqual(await leerJson(solicitud({ contenido: "Respuesta" })), { contenido: "Respuesta" });
});

test("Permite 20000 caracteres multibyte o escapados con el limite de entregas", async () => {
  for (const contenido of ["á".repeat(20000), "\u0001".repeat(20000)]) {
    assert.deepEqual(await leerJson(solicitud({ contenido }), { limite: 131072 }), { contenido });
  }
  await assert.rejects(leerJson(solicitud({ contenido: "a".repeat(131072) }), { limite: 131072 }), error => error.estado === 413);
});

test("La ruta de entrega usa el limite ampliado y conserva el contrato del servicio", async () => {
  const contenido = "á".repeat(20000);
  const salida = respuesta();
  const ruta = "/api/tareas/cursos/curso-prueba/tarea-prueba/mi-entrega";
  const entrada = solicitud({ contenido });
  let llamadas = 0;
  await atenderTareas(entrada, salida, ruta, { entregar: async (token, usuario, curso, tarea, datos) => {
    llamadas++;
    assert.deepEqual([token, usuario, curso, tarea], ["token-prueba", "usuario-prueba", "curso-prueba", "tarea-prueba"]);
    assert.deepEqual(datos, { contenido });
    return { id: "entrega-prueba" };
  } });
  assert.equal(llamadas, 1);
  assert.equal(salida.estado, 200);
  assert.deepEqual(JSON.parse(salida.cuerpo), { entrega: { id: "entrega-prueba" } });
});

test("La publicacion mantiene el limite predeterminado y rechaza limites no acotados", async () => {
  const salida = respuesta();
  await atenderTareas(solicitud({ titulo: "a".repeat(5000) }), salida, "/api/tareas/cursos/curso-prueba/tarea-prueba/publicacion", {
    publicar: async () => { assert.fail("No debe ejecutar el servicio"); }
  });
  assert.equal(salida.estado, 413);
  for (const limite of [0, -1, 131073, Infinity, "4096"]) {
    await assert.rejects(leerJson(solicitud({}), { limite }), /limite de lectura/);
  }
});
