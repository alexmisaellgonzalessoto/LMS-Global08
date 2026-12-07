const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderTareas } = require("../src/rutas_tareas");
test("Crear una tarea admite 10000 caracteres UTF-8 en su descripcion", async () => {
  const contenido = { titulo: "Tarea", descripcion: "ñ".repeat(10000), fecha_limite: "2030-01-01T15:00:00.000Z" };
  const solicitud = Readable.from([Buffer.from(JSON.stringify(contenido))]);
  Object.assign(solicitud, { method: "POST", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
  let estado;
  await atenderTareas(solicitud, { writeHead: e => { estado = e; }, end() {} }, "/api/tareas/cursos/curso", {
    crear: async (_token, _actor, _curso, datos) => { assert.deepEqual(datos, contenido); return datos; }
  });
  assert.equal(estado, 201);
});
test("Crear una tarea sigue rechazando cuerpos que superan 64 KiB", async () => {
  const solicitud = Readable.from([Buffer.from(JSON.stringify({ descripcion: "x".repeat(70000) }))]);
  Object.assign(solicitud, { method: "POST", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
  let estado, llamada = false;
  await atenderTareas(solicitud, { writeHead: e => { estado = e; }, end() {} }, "/api/tareas/cursos/curso", {
    crear: async () => { llamada = true; }
  });
  assert.equal(estado, 413);
  assert.equal(llamada, false);
});
test("Editar un borrador admite una descripcion de 10000 caracteres UTF-8", async () => {
  const contenido = { titulo: "Tarea", descripcion: "ñ".repeat(10000), fecha_limite: "2030-01-01T15:00:00.000Z" };
  const solicitud = Readable.from([Buffer.from(JSON.stringify(contenido))]);
  Object.assign(solicitud, { method: "PUT", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
  let estado;
  await atenderTareas(solicitud, { writeHead: e => { estado = e; }, end() {} }, "/api/tareas/cursos/curso/tarea", {
    editar: async (_token, _actor, _curso, _tarea, datos) => { assert.deepEqual(datos, contenido); return datos; }
  });
  assert.equal(estado, 200);
});
