import { test } from "node:test";
import assert from "node:assert/strict";
import { crearClienteApi } from "../src/cliente_api.js";
import { crearControlEvaluaciones } from "../src/control_evaluaciones.js";

const id = "00000000-0000-4000-8000-000000000001";
test("Consulta evaluaciones con el curso y cursor validados y conserva la etapa de la API", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token",
    solicitar: async (url, opciones) => { llamadas.push({ url, opciones }); return new Response('{"evaluaciones":[],"siguiente":null}', { headers: { "Content-Type": "application/json" } }); } });
  await api.listarEvaluaciones(id, id);
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/evaluaciones/cursos/${id}?despues=${id}`);
  assert.equal(llamadas[0].opciones.method, "GET");
  assert.equal(llamadas[0].opciones.body, undefined);
  assert.equal(llamadas[0].opciones.headers.Authorization, "Bearer token");
  await assert.rejects(api.listarEvaluaciones("../otro"), { estado: 400 });
  await assert.rejects(api.listarEvaluaciones(id, "invalido"), { estado: 400 });
  assert.equal(llamadas.length, 1);
});

test("Rechaza cierres anteriores o iguales a la apertura y fechas sin zona horaria", async () => {
  for (const cierra_en of ["2026-12-08T12:00:00Z", "2026-12-08T11:00:00Z", "2026-12-09T12:00:00", "invalido"]) {
    let vista;
    const control = crearControlEvaluaciones({ mostrar: v => { vista = v; }, api: { listarEvaluaciones: async () => ({
      evaluaciones: [{ id, titulo: "Evaluacion", descripcion: "", publicada: true, abre_en: "2026-12-08T12:00:00Z", cierra_en }], siguiente: null
    }) } });
    assert.equal(await control.abrir(id), false);
    assert.equal(vista.estado, "error");
    assert.deepEqual(vista.evaluaciones, []);
  }
});
