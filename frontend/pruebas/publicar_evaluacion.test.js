import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionPreguntas } from "../src/gestion_preguntas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", abre_en: "2030-01-01T15:00:00Z", cierra_en: "2030-01-01T16:00:00Z", publicada: false };
const pregunta = n => ({ id: id(n), enunciado: "Pregunta", orden: n, puntaje: 1, opciones: [
  { id: id(n + 10), texto: "A", orden: 1, correcta: true }, { id: id(n + 20), texto: "B", orden: 2, correcta: false }
] });
function preparar(cambios = {}) {
  const vistas = [], permisos = [], llamadas = []; let actualizaciones = 0;
  const control = crearGestionPreguntas({ api: { listarPreguntasDocente: async () => ({ preguntas: [pregunta(3)], siguiente: null }),
    publicarEvaluacion: async (...args) => { llamadas.push(args); return { evaluacion: { ...evaluacion, publicada: true } }; }, ...cambios },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e), alCambiar: () => { actualizaciones++; }, reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, permisos, llamadas, actualizaciones: () => actualizaciones };
}
test("Publica solo con confirmacion y bloquea las preguntas tras recibir el estado publicado", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]);
  assert.equal(p.vistas.at(-1).puedePublicar, true); assert.equal(await p.control.publicarEvaluacion(false), false);
  assert.equal(await p.control.publicarEvaluacion(true), true); assert.deepEqual(p.llamadas, [[id(1), id(2)]]);
  assert.equal(p.vistas.at(-1).publicada, true); assert.equal(p.vistas.at(-1).editable, false);
  assert.equal(await p.control.publicarEvaluacion(true), false); assert.equal(p.actualizaciones(), 1);
});
test("No publica sin preguntas, con paginas pendientes o con un borrador sin guardar", async () => {
  for (const pagina of [{ preguntas: [], siguiente: null }, { preguntas: [pregunta(3)], siguiente: id(3) }]) {
    const p = preparar({ listarPreguntasDocente: async () => pagina }); await p.control.abrir(id(1), evaluacion, ["docentes"]);
    assert.equal(await p.control.publicarEvaluacion(true), false); assert.equal(p.llamadas.length, 0);
  }
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]);
  p.control.editar({ enunciado: "Sin guardar", orden: "4", puntaje: "1", opciones: ["A", "B"], correcta: "0" });
  assert.equal(p.vistas.at(-1).puedePublicar, false); assert.equal(await p.control.publicarEvaluacion(true), false);
});
test("Habilita la publicacion al completar todas las paginas y respeta la apertura futura", async () => {
  const p = preparar({ listarPreguntasDocente: async (_c, _e, cursor) => cursor ? { preguntas: [pregunta(4)], siguiente: null }
    : { preguntas: [pregunta(3)], siguiente: id(3) } });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); await p.control.cargar(); assert.equal(p.vistas.at(-1).puedePublicar, true);
  await p.control.abrir(id(1), { ...evaluacion, abre_en: "2020-01-01T15:00:00Z" }, ["docentes"]);
  assert.equal(await p.control.publicarEvaluacion(true), false);
});
test("Una respuesta perdida no reintenta ni confirma la publicacion y permite comprobar el estado al reabrir", async () => {
  let llamadas = 0;
  const p = preparar({ publicarEvaluacion: async () => { llamadas++; throw new Error(); } });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); assert.equal(await p.control.publicarEvaluacion(true), false);
  assert.equal(p.vistas.at(-1).publicacionIncierta, true); assert.equal(await p.control.publicarEvaluacion(true), false); assert.equal(llamadas, 1);
  await p.control.abrir(id(1), { ...evaluacion, publicada: true }, ["docentes"]);
  assert.equal(p.vistas.at(-1).publicada, true); assert.equal(p.vistas.at(-1).publicacionIncierta, false);
});
test("Descarta una confirmacion tardia y contiene rechazos de permisos y recibos ajenos", async () => {
  let resolver;
  const p = preparar({ publicarEvaluacion: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); const proceso = p.control.publicarEvaluacion(true);
  assert.equal(await p.control.publicarEvaluacion(true), false); p.control.limpiar(); resolver({ evaluacion: { ...evaluacion, publicada: true } });
  assert.equal(await proceso, false); assert.equal(p.actualizaciones(), 0);
  for (const respuesta of [async () => { throw { estado: 403 }; }, async () => ({ evaluacion: { ...evaluacion, id: id(9), publicada: true } })]) {
    const q = preparar({ publicarEvaluacion: respuesta }); await q.control.abrir(id(1), evaluacion, ["docentes"]);
    assert.equal(await q.control.publicarEvaluacion(true), false); assert.equal(q.actualizaciones(), 0);
  }
});
test("La API publica por PUT enviando solo publicada true y valida los identificadores", async () => {
  let url, opciones;
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (u, o) => {
    url = u; opciones = o; return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.publicarEvaluacion(id(1), id(2)); assert.ok(url.endsWith(`/cursos/${id(1)}/${id(2)}/publicacion`));
  assert.equal(opciones.method, "PUT"); assert.deepEqual(JSON.parse(opciones.body), { publicada: true });
  await assert.rejects(api.publicarEvaluacion(id(1), "otro"), { estado: 400 });
});
