const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderAcademico } = require("../src/academico");
test("Crear y editar clases admite 4000 caracteres escapados y mantiene el limite de 32 KiB", async () => {
  for (const metodo of ["POST", "PUT"]) for (const descripcion of ["\u0001".repeat(4000), "x".repeat(40000)]) {
    const datos = { titulo: "Clase", descripcion, inicio: "2030-01-01T15:00:00.000Z", fin: "2030-01-01T16:00:00.000Z" };
    const solicitud = Readable.from([Buffer.from(JSON.stringify(datos))]);
    Object.assign(solicitud, { method: metodo, headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
    let estado, llamada = false;
    const ejecutar = async (...args) => { llamada = true; assert.deepEqual(args.at(-1), datos); return datos; };
    await atenderAcademico(solicitud, { writeHead: e => { estado = e; }, end() {} }, `/api/academico/cursos/curso/clases${metodo === "PUT" ? "/clase" : ""}`, {
      crearClase: ejecutar, actualizarClase: ejecutar
    });
    assert.equal(estado, descripcion.length > 4000 ? 413 : metodo === "POST" ? 201 : 200); assert.equal(llamada, descripcion.length <= 4000);
  }
});
