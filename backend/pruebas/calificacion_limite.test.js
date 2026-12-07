const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderTareas } = require("../src/rutas_tareas");
test("La ruta de calificacion admite retroalimentacion UTF-8 de 4000 caracteres", async () => {
  const contenido = { porcentaje: 50, retroalimentacion: "�".repeat(4000) };
  const solicitud = Readable.from([Buffer.from(JSON.stringify(contenido))]);
  Object.assign(solicitud, { method: "PUT", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
  let estado;
  const respuesta = { writeHead: e => { estado = e; }, end() {} };
  await atenderTareas(solicitud, respuesta, "/api/tareas/cursos/curso/tarea/entregas/entrega/calificacion", {
    calificar: async (_token, _actor, _curso, _tarea, _entrega, datos) => { assert.deepEqual(datos, contenido); return datos; }
  });
  assert.equal(estado, 200);
});
