import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlResultado } from "../src/control_resultado.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion del curso", publicada: true };
const resultado = { id: id(3), evaluacion_id: id(2), porcentaje: 75.25, iniciado_en: "2026-12-01T12:00:00Z", finalizado_en: "2026-12-01T13:00:00Z" };
function preparar(consultarResultado) {
  const vistas = [], permisos = [];
  const control = crearControlResultado({ api: { consultarResultado }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos };
}
test("Muestra el porcentaje real incluidos cero y decimales y descarta campos adicionales", async () => {
  for (const porcentaje of [0, 75.25, 100]) {
    const p = preparar(async (curso, evaluacionId) => {
      assert.equal(curso, id(1)); assert.equal(evaluacionId, id(2));
      return { resultado: { ...resultado, porcentaje, secreto: "privado" } };
    });
    assert.equal(await p.control.abrir(id(1), evaluacion), true);
    assert.equal(p.vistas.at(-1).resultado.porcentaje, porcentaje);
    assert.equal(JSON.stringify(p.vistas).includes("privado"), false);
  }
});
test("Un resultado pendiente no muestra cero ni conserva la nota anterior", async () => {
  for (const estado of [404, 409]) {
    let veces = 0;
    const p = preparar(async () => { if (++veces === 1) return { resultado }; throw { estado }; });
    await p.control.abrir(id(1), evaluacion);
    assert.equal(await p.control.consultar(), true);
    assert.equal(p.vistas.at(-1).estado, "pendiente");
    assert.equal(p.vistas.at(-1).resultado, null);
  }
});
test("Rechaza resultados ajenos, notas invalidas y fechas incoherentes", async () => {
  for (const cambio of [{ evaluacion_id: id(9) }, { porcentaje: "75" }, { porcentaje: -1 }, { porcentaje: 101 },
    { porcentaje: 12.345 }, { finalizado_en: null }, { finalizado_en: "2026-12-01T11:00:00Z" }, { iniciado_en: "2026-12-01T12:00:00" }]) {
    const p = preparar(async () => ({ resultado: { ...resultado, ...cambio } }));
    assert.equal(await p.control.abrir(id(1), evaluacion), false);
    assert.equal(p.vistas.at(-1).resultado, null);
  }
});
test("Cambiar de evaluacion o limpiar la sesion descarta respuestas anteriores", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  const proceso = p.control.abrir(id(1), evaluacion);
  assert.equal(await p.control.consultar(), false);
  p.control.limpiar();
  resolver({ resultado });
  assert.equal(await proceso, false);
  assert.equal(p.vistas.at(-1).activa, false);
});
test("No consulta borradores ni identificadores invalidos y borra resultados al perder permisos", async () => {
  for (const estado of [401, 403]) {
    let llamadas = 0;
    const p = preparar(async () => { llamadas++; throw { estado }; });
    assert.equal(await p.control.abrir("otro", evaluacion), false);
    assert.equal(await p.control.abrir(id(1), { ...evaluacion, publicada: false }), false);
    assert.equal(llamadas, 0);
    await p.control.abrir(id(1), evaluacion);
    assert.deepEqual(p.permisos, [estado]);
    assert.equal(p.vistas.at(-1).activa, false);
  }
});
test("Consulta el resultado propio por GET sin enviar identidades en el cuerpo", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token",
    solicitar: async (url, opciones) => { llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } }); } });
  await api.consultarResultado(id(1), id(2));
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/evaluaciones/cursos/${id(1)}/${id(2)}/mi-intento/resultado`);
  assert.equal(llamadas[0].opciones.method, "GET");
  assert.equal(llamadas[0].opciones.body, undefined);
  await assert.rejects(api.consultarResultado(id(1), "otro"), { estado: 400 });
  assert.equal(llamadas.length, 1);
});
