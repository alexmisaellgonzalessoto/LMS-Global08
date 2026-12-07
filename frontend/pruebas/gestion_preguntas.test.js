import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionPreguntas } from "../src/gestion_preguntas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", abre_en: "2030-01-01T15:00:00Z", publicada: false };
const borrador = { enunciado: "Pregunta", orden: "1", puntaje: "2.5", opciones: ["A", "B"], correcta: "0" };
const pregunta = (n = 3, orden = 1) => ({ id: id(n), enunciado: "Pregunta", orden, puntaje: 2.5,
  opciones: [{ id: id(n + 10), texto: "A", orden: 1, correcta: true }, { id: id(n + 11), texto: "B", orden: 2, correcta: false }] });
function preparar(cambios = {}) {
  const vistas = [], permisos = [], llamadas = [];
  const control = crearGestionPreguntas({ api: { listarPreguntasDocente: async () => ({ preguntas: [], siguiente: null }),
    agregarPregunta: async (...args) => { llamadas.push(args); return { pregunta: pregunta() }; }, ...cambios }, mostrar: v => vistas.push(v),
    alPerderAcceso: e => permisos.push(e), reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, permisos, llamadas };
}
test("Guarda la pregunta con opciones y una unica respuesta correcta y evita repetir el POST", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.editar(borrador);
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).guardada, id(3));
  assert.equal(await p.control.guardar(), false);
  assert.deepEqual(p.llamadas[0], [id(1), id(2), { enunciado: "Pregunta", orden: 1, puntaje: 2.5, opciones: [{ texto: "A", correcta: true }, { texto: "B", correcta: false }] }]);
  assert.equal(p.control.nueva(), true); assert.equal(p.vistas.at(-1).guardada, null);
});
test("Rechaza opciones repetidas, campos vacios, puntajes invalidos y ausencia de respuesta correcta", async () => {
  for (const cambio of [{ opciones: ["A", " a "] }, { opciones: ["", "B"] }, { correcta: "" }, { correcta: "9" }, { orden: "0" }, { puntaje: "0" }, { puntaje: "1.234" }]) {
    const p = preparar(); await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.editar({ ...borrador, ...cambio });
    assert.equal(await p.control.guardar(), false); assert.equal(p.llamadas.length, 0);
  }
});
test("Pagina por orden y descarta claves internas y opciones con metadatos incoherentes", async () => {
  const p = preparar({ listarPreguntasDocente: async (_c, _e, cursor) => cursor
    ? { preguntas: [pregunta(4, 2)], siguiente: null } : { preguntas: [{ ...pregunta(9), privado: "secreto" }], siguiente: id(9) } });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); await p.control.cargar();
  assert.deepEqual(p.vistas.at(-1).preguntas.map(p => p.id), [id(9), id(4)]); assert.equal(JSON.stringify(p.vistas).includes("secreto"), false);
});
test("Un guardado incierto se comprueba con el listado antes de habilitar otro envio", async () => {
  let guardada = false, llamadas = 0;
  const p = preparar({ listarPreguntasDocente: async () => ({ preguntas: guardada ? [pregunta()] : [], siguiente: null }),
    agregarPregunta: async () => { guardada = true; llamadas++; throw new Error(); } });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.editar(borrador); assert.equal(await p.control.guardar(), false);
  assert.equal(await p.control.guardar(), false); await p.control.cargar(true);
  assert.equal(p.vistas.at(-1).guardada, id(3)); assert.equal(p.vistas.at(-1).incierta, false); assert.equal(llamadas, 1);
});
test("Impide cambios en evaluaciones publicadas o abiertas y rechaza roles sin permiso", async () => {
  const p = preparar(); assert.equal(await p.control.abrir(id(1), evaluacion, ["estudiantes"]), false);
  for (const cambio of [{ publicada: true }, { abre_en: "2020-01-01T15:00:00Z" }]) {
    await p.control.abrir(id(1), { ...evaluacion, ...cambio }, ["docentes"]);
    assert.equal(p.vistas.at(-1).editable, false); assert.equal(p.control.editar(borrador), false); assert.equal(await p.control.guardar(), false);
  }
});
test("Cerrar la sesion descarta recibos tardios y perder permisos limpia las respuestas correctas", async () => {
  let resolver;
  const p = preparar({ agregarPregunta: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); p.control.editar(borrador); const proceso = p.control.guardar();
  p.control.limpiar(); resolver({ pregunta: pregunta() }); assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
  const q = preparar({ listarPreguntasDocente: async () => { throw { estado: 403 }; } });
  await q.control.abrir(id(1), evaluacion, ["docentes"]); assert.deepEqual(q.permisos, [403]); assert.deepEqual(q.vistas.at(-1).preguntas, []);
});
test("La API usa GET para consultar y POST con campos permitidos para agregar", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  const datos = { enunciado: "Pregunta", orden: 1, puntaje: 2.5, opciones: [{ texto: "A", correcta: true, id: id(9) }, { texto: "B", correcta: false }], institucion_id: id(8) };
  await api.listarPreguntasDocente(id(1), id(2)); await api.agregarPregunta(id(1), id(2), datos);
  assert.equal(llamadas[0].opciones.method, "GET"); assert.equal(llamadas[1].opciones.method, "POST");
  const cuerpo = JSON.parse(llamadas[1].opciones.body); assert.equal(Object.hasOwn(cuerpo, "institucion_id"), false); assert.equal(Object.hasOwn(cuerpo.opciones[0], "id"), false);
  await assert.rejects(api.agregarPregunta(id(1), id(2), { ...datos, opciones: [{ texto: "A", correcta: true }, { texto: "B", correcta: true }] }), { estado: 400 });
});
