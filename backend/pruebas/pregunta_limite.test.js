const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderEvaluaciones } = require("../src/rutas_evaluaciones");
test("Agregar preguntas admite el maximo de caracteres escapados y mantiene un limite de 128 KiB", async () => {
  for (const excedida of [false, true]) {
    const datos = { enunciado: excedida ? "x".repeat(131072) : "\u0001".repeat(4000), orden: 1, puntaje: 1,
      opciones: Array.from({ length: 6 }, (_, i) => ({ texto: `${i}${"\u0001".repeat(1999)}`, correcta: i === 0 })) };
    const solicitud = Readable.from([Buffer.from(JSON.stringify(datos))]);
    Object.assign(solicitud, { method: "POST", headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
    let estado, llamada = false;
    await atenderEvaluaciones(solicitud, { writeHead: e => { estado = e; }, end() {} }, "/api/evaluaciones/cursos/curso/evaluacion/preguntas", {
      agregarPregunta: async (...args) => { llamada = true; assert.deepEqual(args.at(-1), datos); return datos; }
    });
    assert.equal(estado, excedida ? 413 : 201); assert.equal(llamada, !excedida);
  }
});
