import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionPreguntas } from "../src/gestion_preguntas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", abre_en: "2030-01-01T15:00:00Z", publicada: false };
const pregunta = { id: id(3), enunciado: "Pregunta", orden: 1, puntaje: 1,
  opciones: [{ id: id(4), orden: 1, texto: "A", correcta: true }, { id: id(5), orden: 2, texto: "B", correcta: false }] };
function preparar(cambios = {}) {
  const vistas = [], llamadas = [], permisos = [];
  const control = crearGestionPreguntas({ api: { listarPreguntasDocente: async () => ({ preguntas: [pregunta], siguiente: null }),
    eliminarPregunta: async (...args) => { llamadas.push(args); return { pregunta: { id: id(3) } }; }, ...cambios },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e), reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, llamadas, permisos };
}
test("Solo elimina preguntas del listado despues de una confirmacion explicita y obliga a revisar el listado", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]);
  assert.equal(p.control.elegirEliminacion(id(9)), false); assert.equal(p.control.elegirEliminacion(id(3)), true);
  assert.equal(p.vistas.at(-1).puedePublicar, false); assert.equal(await p.control.eliminar(false), false);
  assert.equal(await p.control.eliminar(true), true); assert.deepEqual(p.llamadas, [[id(1), id(2), id(3)]]);
  assert.equal(p.vistas.at(-1).eliminacion, null); assert.equal(p.vistas.at(-1).puedePublicar, false);
});
test("Cancelar conserva la pregunta y no llama al servidor", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.elegirEliminacion(id(3));
  assert.equal(p.control.cancelarEliminacion(), true); assert.equal(await p.control.eliminar(true), false);
  assert.equal(p.vistas.at(-1).preguntas[0].id, id(3)); assert.equal(p.llamadas.length, 0);
});
test("Un retiro incierto se comprueba por el listado sin repetir automaticamente la eliminacion", async () => {
  let eliminada = false, llamadas = 0;
  const p = preparar({ listarPreguntasDocente: async () => ({ preguntas: eliminada ? [] : [pregunta], siguiente: null }),
    eliminarPregunta: async () => { llamadas++; eliminada = true; throw new Error(); } });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.elegirPregunta(id(3)); p.control.elegirEliminacion(id(3));
  assert.equal(await p.control.eliminar(true), false); assert.equal(await p.control.eliminar(true), false);
  assert.equal(p.control.cancelarEliminacion(), false); await p.control.cargar(true);
  assert.equal(p.vistas.at(-1).eliminacionIncierta, false); assert.equal(p.vistas.at(-1).eliminacion, null);
  assert.equal(p.vistas.at(-1).editando, null); assert.deepEqual(p.vistas.at(-1).preguntas, []); assert.equal(llamadas, 1);
});
test("No elimina evaluaciones abiertas o publicadas y rechaza un recibo de otra pregunta", async () => {
  const p = preparar();
  for (const cambio of [{ publicada: true }, { abre_en: "2020-01-01T15:00:00Z" }]) {
    await p.control.abrir(id(1), { ...evaluacion, ...cambio }, ["docentes"]); assert.equal(p.control.elegirEliminacion(id(3)), false);
    assert.equal(await p.control.eliminar(true), false);
  }
  const q = preparar({ eliminarPregunta: async () => ({ pregunta: { id: id(9) } }) });
  await q.control.abrir(id(1), evaluacion, ["docentes"]); q.control.elegirEliminacion(id(3));
  assert.equal(await q.control.eliminar(true), false); assert.equal(q.vistas.at(-1).preguntas.length, 1);
});
test("Cerrar la sesion descarta recibos tardios y perder permisos limpia la seleccion", async () => {
  let resolver;
  const p = preparar({ eliminarPregunta: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.elegirEliminacion(id(3)); const proceso = p.control.eliminar(true);
  assert.equal(await p.control.eliminar(true), false); p.control.limpiar(); resolver({ pregunta: { id: id(3) } });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
  const q = preparar({ eliminarPregunta: async () => { throw { estado: 403 }; } });
  await q.control.abrir(id(1), evaluacion, ["docentes"]); q.control.elegirEliminacion(id(3)); await q.control.eliminar(true);
  assert.deepEqual(q.permisos, [403]); assert.equal(q.vistas.at(-1).eliminacion, null);
});
test("La API elimina por DELETE sin cuerpo y exige la respuesta JSON del contrato", async () => {
  const llamadas = [];
  let respuesta = () => new Response(JSON.stringify({ pregunta: { id: id(3) } }), { headers: { "Content-Type": "application/json" } });
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => { llamadas.push({ url, opciones }); return respuesta(); } });
  assert.deepEqual(await api.eliminarPregunta(id(1), id(2), id(3)), { pregunta: { id: id(3) } });
  assert.ok(llamadas[0].url.endsWith(`/cursos/${id(1)}/${id(2)}/preguntas/${id(3)}`)); assert.equal(llamadas[0].opciones.method, "DELETE"); assert.equal(llamadas[0].opciones.body, undefined);
  respuesta = () => new Response(null, { status: 204 }); await assert.rejects(api.eliminarPregunta(id(1), id(2), id(3)), { estado: 502 });
  await assert.rejects(api.eliminarPregunta(id(1), id(2), "otro"), { estado: 400 }); assert.equal(llamadas.length, 2);
});
