import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlIntento } from "../src/control_intento.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", publicada: true };
const registro = { id: id(3), evaluacion_id: id(2), iniciado_en: "2026-12-01T12:00:00Z", finalizado_en: null };
const pregunta = (n = 4, orden = 1) => ({ id: id(n), orden, enunciado: "Pregunta", puntaje: 1, opcion_seleccionada_id: id(n + 1),
  opciones: [{ id: id(n + 1), orden: 1, texto: "Primera", correcta: true }, { id: id(n + 2), orden: 2, texto: "Segunda", correcta: false }] });
function preparar({ iniciar = async () => ({ intento: registro }), preguntas = async () => ({ preguntas: [pregunta()], siguiente: null }) } = {}) {
  const vistas = [], permisos = [], llamadas = [];
  const control = crearControlIntento({ api: {
    iniciarIntento: async (...args) => { llamadas.push(["iniciar", ...args]); return iniciar(...args); },
    consultarPreguntasIntento: async (...args) => { llamadas.push(["preguntas", ...args]); return preguntas(...args); }
  }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos, llamadas };
}
test("Inicia o retoma el intento y muestra las preguntas sin campos de correccion", async () => {
  const p = preparar();
  assert.equal(await p.control.abrir(id(1), evaluacion), true);
  assert.deepEqual(p.llamadas, [["iniciar", id(1), id(2)], ["preguntas", id(1), id(2), null]]);
  assert.equal(p.vistas.at(-1).intento.id, id(3));
  assert.equal(p.vistas.at(-1).preguntas[0].opcion_seleccionada_id, id(5));
  assert.equal(JSON.stringify(p.vistas).includes("correcta"), false);
  assert.equal(p.vistas.at(-1).puedeRetomar, true);
  assert.equal(await p.control.cargar(), false);
});
test("Pagina por el orden de preguntas y usa el cursor del servidor", async () => {
  const p = preparar({ preguntas: async (_c, _e, cursor) => cursor === null
    ? { preguntas: [pregunta(9)], siguiente: id(9) } : { preguntas: [pregunta(4, 2)], siguiente: null } });
  await p.control.abrir(id(1), evaluacion);
  assert.equal(await p.control.cargar(), true);
  assert.deepEqual(p.vistas.at(-1).preguntas.map(p => p.id), [id(9), id(4)]);
});
test("No consulta preguntas de un intento finalizado", async () => {
  const p = preparar({ iniciar: async () => ({ intento: { ...registro, finalizado_en: "2026-12-01T13:00:00Z" } }) });
  await p.control.abrir(id(1), evaluacion);
  assert.equal(p.vistas.at(-1).estado, "finalizada");
  assert.equal(p.vistas.at(-1).puedeRetomar, false);
  assert.equal(p.llamadas.length, 1);
});
test("Un fallo de inicio no se reintenta automaticamente y una accion explicita recupera el intento", async () => {
  let veces = 0;
  const p = preparar({ iniciar: async () => { if (++veces === 1) throw new Error("detalle privado"); return { intento: registro }; } });
  assert.equal(await p.control.abrir(id(1), evaluacion), false);
  assert.equal(veces, 1);
  assert.equal(p.vistas.at(-1).puedeRetomar, true);
  assert.equal(await p.control.retomar(), true);
  assert.equal(veces, 2);
  assert.equal(JSON.stringify(p.vistas).includes("detalle privado"), false);
});
test("Descarta respuestas tardias al cerrar la sesion y evita el doble inicio", async () => {
  let resolver;
  const p = preparar({ iniciar: () => new Promise(r => { resolver = r; }) });
  const proceso = p.control.abrir(id(1), evaluacion);
  assert.equal(await p.control.abrir(id(1), evaluacion), false);
  assert.equal(await p.control.retomar(), false);
  p.control.limpiar();
  resolver({ intento: registro });
  assert.equal(await proceso, false);
  assert.equal(p.vistas.at(-1).activa, false);
  assert.equal(p.llamadas.length, 1);
});
test("Rechaza preguntas incoherentes y conserva el cursor para reintentar", async () => {
  for (const cambio of [{ orden: 0 }, { puntaje: 0 }, { opcion_seleccionada_id: id(99) }, { opciones: [] }, { enunciado: "x".repeat(4001) }]) {
    const p = preparar({ preguntas: async () => ({ preguntas: [{ ...pregunta(), ...cambio }], siguiente: null }) });
    assert.equal(await p.control.abrir(id(1), evaluacion), false);
    assert.deepEqual(p.vistas.at(-1).preguntas, []);
    assert.equal(p.vistas.at(-1).estado, "error");
  }
});
test("Distingue la falta de permisos y los intentos no disponibles", async () => {
  for (const estado of [401, 403, 404, 409]) {
    const p = preparar({ iniciar: async () => { throw { estado }; } });
    assert.equal(await p.control.abrir(id(1), evaluacion), false);
    if ([401, 403].includes(estado)) { assert.equal(p.vistas.at(-1).activa, false); assert.deepEqual(p.permisos, [estado]); }
    else { assert.equal(p.vistas.at(-1).estado, "no_disponible"); assert.equal(await p.control.retomar(), false); }
  }
});
test("La API usa POST sin identidad y GET paginado con identificadores validados", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.iniciarIntento(id(1), id(2));
  await api.consultarPreguntasIntento(id(1), id(2), id(4));
  assert.equal(llamadas[0].opciones.method, "POST");
  assert.equal(llamadas[0].opciones.body, undefined);
  assert.equal(llamadas[1].url, `https://api.ejemplo.com/etapa/api/evaluaciones/cursos/${id(1)}/${id(2)}/mi-intento/preguntas?despues=${id(4)}`);
  assert.equal(llamadas[1].opciones.method, "GET");
  await assert.rejects(api.iniciarIntento("otro", id(2)), { estado: 400 });
  await assert.rejects(api.consultarPreguntasIntento(id(1), id(2), "otro"), { estado: 400 });
  assert.equal(llamadas.length, 2);
});
