import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlIntento } from "../src/control_intento.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Prueba", publicada: true };
const registro = { id: id(3), evaluacion_id: id(2), iniciado_en: "2026-12-01T12:00:00Z", finalizado_en: null };
function preparar({ guardar, finalizar, cursor = null } = {}) {
  let opcion = null, cerrado = false;
  const vistas = [], llamadas = [];
  const control = crearControlIntento({ mostrar: v => vistas.push(v), api: {
    iniciarIntento: async () => ({ intento: { ...registro, finalizado_en: cerrado ? "2026-12-01T13:00:00Z" : null } }),
    consultarPreguntasIntento: async () => ({ preguntas: [{ id: id(4), orden: 1, enunciado: "Pregunta", puntaje: 1,
      opcion_seleccionada_id: opcion, opciones: [{ id: id(5), orden: 1, texto: "A" }, { id: id(6), orden: 2, texto: "B" }] }], siguiente: cursor }),
    guardarRespuesta: async (...args) => {
      llamadas.push(["guardar", ...args]); opcion = args[3];
      return guardar ? guardar(...args) : { respuesta: { pregunta_id: id(4), opcion_id: opcion, respondida_en: "2026-12-01T12:01:00Z" } };
    },
    finalizarIntento: async (...args) => {
      llamadas.push(["finalizar", ...args]); cerrado = true;
      return finalizar ? finalizar(...args) : { intento: { ...registro, finalizado_en: "2026-12-01T13:00:00Z" } };
    }
  } });
  return { control, vistas, llamadas };
}
test("Guarda solo la opcion elegida y confirma la respuesta antes de permitir finalizar", async () => {
  const p = preparar(); await p.control.abrir(id(1), evaluacion);
  assert.equal(p.control.editar(id(4), id(99)), false);
  assert.equal(p.control.editar(id(4), id(5)), true);
  assert.equal(p.vistas.at(-1).puedeFinalizar, false);
  assert.equal(await p.control.finalizar(true), false);
  assert.equal(await p.control.guardar(id(4)), true);
  assert.deepEqual(p.llamadas[0], ["guardar", id(1), id(2), id(4), id(5)]);
  assert.equal(p.vistas.at(-1).preguntas[0].opcion_seleccionada_id, id(5));
  assert.equal(p.vistas.at(-1).sinResponder, 0);
  assert.equal(p.vistas.at(-1).puedeFinalizar, true);
  assert.equal(await p.control.finalizar(false), false);
  assert.equal(await p.control.finalizar(true), true);
  assert.equal(p.vistas.at(-1).estado, "finalizada");
  assert.equal(p.control.editar(id(4), id(6)), false);
});
test("No finaliza hasta consultar todas las paginas y permite preguntas sin responder con confirmacion", async () => {
  const paginado = preparar({ cursor: id(4) }); await paginado.control.abrir(id(1), evaluacion);
  assert.equal(await paginado.control.finalizar(true), false);
  const p = preparar(); await p.control.abrir(id(1), evaluacion);
  assert.equal(p.vistas.at(-1).sinResponder, 1);
  assert.equal(await p.control.finalizar(true), true);
});
test("Una respuesta perdida exige consultar el servidor y recupera la seleccion guardada", async () => {
  const p = preparar({ guardar: async () => { throw new Error("red"); } });
  await p.control.abrir(id(1), evaluacion); p.control.editar(id(4), id(5));
  assert.equal(await p.control.guardar(id(4)), false);
  assert.equal(p.vistas.at(-1).editable, false);
  assert.equal(await p.control.finalizar(true), false);
  assert.equal(await p.control.guardar(id(4)), false);
  await p.control.retomar();
  assert.equal(p.vistas.at(-1).preguntas[0].opcion_seleccionada_id, id(5));
  assert.deepEqual(p.vistas.at(-1).borradores, {});
  assert.equal(p.vistas.at(-1).puedeFinalizar, true);
  assert.equal(p.llamadas.length, 1);
});
test("Una finalizacion con respuesta perdida no se repite automaticamente y se recupera como cerrada", async () => {
  const p = preparar({ finalizar: async () => { throw new Error(); } });
  await p.control.abrir(id(1), evaluacion);
  assert.equal(await p.control.finalizar(true), false);
  assert.equal(await p.control.finalizar(true), false);
  await p.control.retomar();
  assert.equal(p.vistas.at(-1).estado, "finalizada");
  assert.equal(p.llamadas.length, 1);
});
test("El cierre de sesion descarta recibos tardios y evita guardados simultaneos", async () => {
  let resolver;
  const p = preparar({ guardar: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(id(1), evaluacion); p.control.editar(id(4), id(5));
  const proceso = p.control.guardar(id(4));
  assert.equal(await p.control.guardar(id(4)), false);
  p.control.limpiar();
  resolver({ respuesta: { pregunta_id: id(4), opcion_id: id(5), respondida_en: "2026-12-01T12:01:00Z" } });
  assert.equal(await proceso, false);
  assert.equal(p.vistas.at(-1).activa, false);
});
test("La API guarda la opcion y finaliza con cuerpos minimos y sin identidades", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.guardarRespuesta(id(1), id(2), id(4), id(5)); await api.finalizarIntento(id(1), id(2));
  assert.deepEqual(JSON.parse(llamadas[0].opciones.body), { opcion_id: id(5) });
  assert.equal(llamadas[1].opciones.body, "{}");
  assert.equal(llamadas[1].opciones.method, "PUT");
  await assert.rejects(api.guardarRespuesta(id(1), id(2), id(4), "otro"), { estado: 400 });
  await assert.rejects(api.finalizarIntento("otro", id(2)), { estado: 400 });
  assert.equal(llamadas.length, 2);
});
