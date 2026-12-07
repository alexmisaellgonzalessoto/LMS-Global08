const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { atenderEvaluaciones } = require("../src/rutas_evaluaciones");
test("Agregar y editar preguntas admite el maximo de caracteres escapados y mantiene un limite de 128 KiB", async () => {
  for (const metodo of ["POST", "PUT"]) for (const excedida of [false, true]) {
    const datos = { enunciado: excedida ? "x".repeat(131072) : "\u0001".repeat(4000), orden: 1, puntaje: 1,
      opciones: Array.from({ length: 6 }, (_, i) => ({ texto: `${i}${"\u0001".repeat(1999)}`, correcta: i === 0 })) };
    const solicitud = Readable.from([Buffer.from(JSON.stringify(datos))]);
    Object.assign(solicitud, { method: metodo, headers: { "content-type": "application/json" }, tokenAcceso: "prueba", usuario: { id: "actor" } });
    let estado, llamada = false;
    const ejecutar = async (...args) => { llamada = true; assert.deepEqual(args.at(-1), datos); return datos; };
    await atenderEvaluaciones(solicitud, { writeHead: e => { estado = e; }, end() {} }, `/api/evaluaciones/cursos/curso/evaluacion/preguntas${metodo === "PUT" ? "/pregunta" : ""}`, {
      agregarPregunta: ejecutar, editarPregunta: ejecutar
    });
    assert.equal(estado, excedida ? 413 : metodo === "POST" ? 201 : 200); assert.equal(llamada, !excedida);
  }
});
