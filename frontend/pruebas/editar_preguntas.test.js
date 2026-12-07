import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionPreguntas } from "../src/gestion_preguntas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", abre_en: "2030-01-01T15:00:00Z", publicada: false };
const pregunta = { id: id(3), enunciado: "Original", orden: 1, puntaje: 1, opciones: [
  { id: id(4), texto: "A", orden: 1, correcta: true }, { id: id(5), texto: "B", orden: 2, correcta: false }
] };
const campos = { enunciado: "Corregida", orden: "2", puntaje: "2.5", opciones: ["Primera", "Segunda", "Tercera"], correcta: "1" };
function preparar(editarPregunta) {
  const vistas = [], llamadas = [];
  const control = crearGestionPreguntas({ api: {
    listarPreguntasDocente: async () => ({ preguntas: [pregunta], siguiente: null }),
    editarPregunta: async (...args) => { llamadas.push(args); return editarPregunta(...args); }
  }, mostrar: v => vistas.push(v), reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, llamadas };
}
const recibo = (preguntaId, datos) => ({ pregunta: { id: preguntaId, ...datos, opciones: datos.opciones.map((o, i) => ({ ...o, id: id(10 + i), orden: i + 1 })) } });
test("Carga la pregunta y guarda sus cambios por el mismo identificador y con las nuevas opciones", async () => {
  const p = preparar(async (_c, _e, preguntaId, datos) => recibo(preguntaId, datos));
  await p.control.abrir(id(1), evaluacion, ["docentes"]);
  assert.equal(p.control.elegirPregunta(id(9)), false); assert.equal(p.control.elegirPregunta(id(3)), true);
  assert.deepEqual(p.vistas.at(-1).borrador.opciones, ["A", "B"]); assert.equal(p.vistas.at(-1).borrador.correcta, "0");
  p.control.editar(campos); assert.equal(p.vistas.at(-1).puedePublicar, false);
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).guardada, id(3));
  assert.deepEqual(p.llamadas[0].slice(0, 3), [id(1), id(2), id(3)]); assert.equal(p.llamadas[0][3].opciones[1].correcta, true);
});
test("Descartar una edicion recupera el formulario de nueva pregunta sin modificar el listado", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.elegirPregunta(id(3)); p.control.editar(campos);
  assert.equal(p.control.nueva(), true); assert.equal(p.vistas.at(-1).editando, null);
  assert.equal(p.vistas.at(-1).preguntas[0].enunciado, "Original"); assert.equal(p.llamadas.length, 0);
});
test("Rechaza recibos de otra pregunta y bloquea reintentos tras perder la respuesta", async () => {
  for (const respuesta of [async () => { throw new Error(); }, async (_c, _e, _p, datos) => recibo(id(9), datos)]) {
    const p = preparar(respuesta); await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.elegirPregunta(id(3)); p.control.editar(campos);
    assert.equal(await p.control.guardar(), false); assert.equal(await p.control.guardar(), false);
    assert.equal(p.vistas.at(-1).incierta, true); assert.equal(p.llamadas.length, 1);
  }
});
test("No permite editar preguntas publicadas o abiertas y descarta respuestas al cerrar la vista", async () => {
  const p = preparar();
  for (const cambio of [{ publicada: true }, { abre_en: "2020-01-01T15:00:00Z" }]) {
    await p.control.abrir(id(1), { ...evaluacion, ...cambio }, ["docentes"]); assert.equal(p.control.elegirPregunta(id(3)), false);
  }
  let resolver;
  const q = preparar(() => new Promise(r => { resolver = r; }));
  await q.control.abrir(id(1), evaluacion, ["docentes"]); q.control.elegirPregunta(id(3)); q.control.editar(campos);
  const proceso = q.control.guardar(); q.control.limpiar(); resolver(recibo(id(3), { enunciado: "Corregida", orden: 2, puntaje: 2.5, opciones: [{ texto: "Primera", correcta: false }, { texto: "Segunda", correcta: true }, { texto: "Tercera", correcta: false }] }));
  assert.equal(await proceso, false); assert.equal(q.vistas.at(-1).activa, false);
});
test("La API edita por PUT y elimina identificadores de opciones y campos de institucion del cuerpo", async () => {
  let url, opciones;
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (u, o) => {
    url = u; opciones = o; return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.editarPregunta(id(1), id(2), id(3), { ...pregunta, institucion_id: id(9) });
  assert.ok(url.endsWith(`/cursos/${id(1)}/${id(2)}/preguntas/${id(3)}`)); assert.equal(opciones.method, "PUT");
  const cuerpo = JSON.parse(opciones.body); assert.equal(Object.hasOwn(cuerpo, "institucion_id"), false); assert.equal(Object.hasOwn(cuerpo.opciones[0], "id"), false);
  await assert.rejects(api.editarPregunta(id(1), id(2), null, pregunta), { estado: 400 });
  await assert.rejects(api.editarPregunta(id(1), id(2), id(3), { ...pregunta, opciones: [{ texto: "A", correcta: true }, { texto: "a", correcta: false }] }), { estado: 400 });
});
