const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderAcademico } = require("../src/academico");
test("Crear un curso admite 4000 caracteres multibyte o escapados y mantiene un limite acotado", async () => {
  for (const descripcion of ["ñ".repeat(4000), "\u0001".repeat(4000), "x".repeat(40000)]) {
    const datos = { codigo: "CURSO", nombre: "Curso", descripcion };
    const solicitud = Readable.from([Buffer.from(JSON.stringify(datos))]);
    Object.assign(solicitud, { method: "POST", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
    let estado, llamada = false;
    await atenderAcademico(solicitud, { writeHead: e => { estado = e; }, end() {} }, "/api/academico/cursos", {
      crear: async (_token, _actor, contenido) => { llamada = true; assert.deepEqual(contenido, datos); return contenido; }
    });
    assert.equal(estado, descripcion.length > 4000 ? 413 : 201); assert.equal(llamada, descripcion.length <= 4000);
  }
});
