import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionTareas, fechaPeruAIso } from "../src/gestion_tareas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const borrador = { titulo: "Tarea", descripcion: "Instrucciones", fecha: "2030-01-01T10:00" };
const tarea = { id: id(2), curso_id: id(1), titulo: "Tarea", descripcion: "Instrucciones", fecha_limite: "2030-01-01T15:00:00.000Z", publicada: false };
function preparar(cambios = {}) {
  const vistas = [], llamadas = []; let actualizaciones = 0;
  const api = { crearTarea: async (...args) => { llamadas.push(args); return { tarea }; }, publicarTarea: async () => ({ tarea: { ...tarea, publicada: true } }), ...cambios };
  const control = crearGestionTareas({ api, mostrar: v => vistas.push(v), reloj: () => Date.parse("2026-01-01"), alCambiar: () => { actualizaciones++; } });
  return { control, vistas, llamadas, actualizaciones: () => actualizaciones };
}
test("Interpreta el plazo en Peru y rechaza fechas imposibles sin depender de la zona del equipo", () => {
  assert.equal(fechaPeruAIso("2030-01-01T10:00"), "2030-01-01T15:00:00.000Z");
  for (const f of ["2030-02-30T10:00", "2030-01-01T25:00", "2030-01-01", "invalido"]) assert.equal(fechaPeruAIso(f), null);
});
test("Crea el borrador y exige confirmacion para publicar", async () => {
  const p = preparar(); p.control.abrir(id(1), ["docentes"]); p.control.editar(borrador);
  assert.equal(await p.control.crear(), true); assert.equal(p.vistas.at(-1).tarea.publicada, false);
  assert.equal(await p.control.crear(), false); assert.equal(await p.control.publicar(false), false);
  assert.equal(await p.control.publicar(true), true); assert.equal(p.vistas.at(-1).tarea.publicada, true);
  assert.equal(p.actualizaciones(), 2); assert.equal(p.llamadas.length, 1);
});
test("La respuesta perdida bloquea un segundo POST y permite recuperar un borrador desde el listado", async () => {
  let veces = 0;
  const p = preparar({ crearTarea: async () => { veces++; throw new Error(); } });
  p.control.abrir(id(1), ["docentes"]); p.control.editar(borrador);
  assert.equal(await p.control.crear(), false); assert.equal(await p.control.crear(), false); assert.equal(veces, 1);
  assert.equal(p.vistas.at(-1).incierta, true);
  p.control.abrir(id(1), ["docentes"], tarea); assert.equal(p.vistas.at(-1).puedePublicar, true);
});
test("Rechaza roles y fechas invalidas y descarta respuestas tardias al cerrar", async () => {
  let resolver;
  const p = preparar({ crearTarea: () => new Promise(r => { resolver = r; }) });
  assert.equal(p.control.abrir(id(1), ["estudiantes"]), false);
  p.control.abrir(id(1), ["docentes"]); p.control.editar({ ...borrador, fecha: "2020-01-01T10:00" });
  assert.equal(await p.control.crear(), false);
  p.control.editar(borrador); const proceso = p.control.crear(); p.control.limpiar(); resolver({ tarea });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("La API envia solo los campos de la tarea y publica mediante PUT", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.crearTarea(id(1), "Tarea", "ñ".repeat(10000), tarea.fecha_limite); await api.publicarTarea(id(1), id(2));
  assert.equal(llamadas[0].opciones.method, "POST");
  assert.deepEqual(Object.keys(JSON.parse(llamadas[0].opciones.body)), ["titulo", "descripcion", "fecha_limite"]);
  assert.equal(llamadas[1].opciones.method, "PUT"); assert.deepEqual(JSON.parse(llamadas[1].opciones.body), { publicada: true });
  await assert.rejects(api.crearTarea(id(1), "", "", tarea.fecha_limite), { estado: 400 }); assert.equal(llamadas.length, 2);
});
