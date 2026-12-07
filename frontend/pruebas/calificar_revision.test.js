import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlRevision } from "../src/control_revision.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tarea = { id: id(2), titulo: "Tarea" };
function preparar(calificarEntrega) {
  const vistas = [];
  const control = crearControlRevision({ mostrar: v => vistas.push(v), api: { calificarEntrega,
    listarEntregas: async () => ({ entregas: [{ id: id(3), usuario_id: id(4), nombre: "Estudiante", contenido: "Respuesta", entregada_en: "2026-12-01T12:00:00Z" }], siguiente: null }) } });
  return { control, vistas };
}
test("Confirma notas de cero y decimales con retroalimentacion sin enviar identidades", async () => {
  for (const porcentaje of [0, 75.25, 100]) {
    const p = preparar(async (curso, tarea, entrega, nota, retroalimentacion) => {
      assert.deepEqual([curso, tarea, entrega, nota], [id(1), id(2), id(3), porcentaje]);
      return { calificacion: { entrega_id: entrega, porcentaje: nota, retroalimentacion: retroalimentacion.trim(), calificada_en: "2026-12-02T12:00:00Z" } };
    });
    await p.control.abrir(id(1), tarea, ["docentes"]);
    p.control.editar(id(3), String(porcentaje), " Buen trabajo ");
    assert.equal(await p.control.calificar(id(3)), true);
    assert.equal(p.vistas.at(-1).notas[id(3)].porcentaje, porcentaje);
  }
});
test("Un fallo conserva el borrador y no confirma ni repite la calificacion", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; throw { estado: 409 }; });
  await p.control.abrir(id(1), tarea, ["docentes"]); p.control.editar(id(3), "50", "Revisar");
  assert.equal(await p.control.calificar(id(3)), false);
  assert.equal(p.vistas.at(-1).borradores[id(3)].retroalimentacion, "Revisar");
  assert.deepEqual(p.vistas.at(-1).notas, {}); assert.equal(llamadas, 1);
});
test("Rechaza notas invalidas y descarta recibos tardios al limpiar la sesion", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  await p.control.abrir(id(1), tarea, ["docentes"]);
  for (const valor of ["", "-1", "101", "12.345"]) { p.control.editar(id(3), valor, ""); assert.equal(await p.control.calificar(id(3)), false); }
  p.control.editar(id(3), "50", ""); const proceso = p.control.calificar(id(3));
  assert.equal(await p.control.calificar(id(3)), false);
  p.control.limpiar(); resolver({ calificacion: { entrega_id: id(3), porcentaje: 50, retroalimentacion: "", calificada_en: "2026-12-02T12:00:00Z" } });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("La API envia solo porcentaje y retroalimentacion y admite los 4000 caracteres", async () => {
  let opciones;
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com", obtenerToken: () => "token", solicitar: async (_url, o) => {
    opciones = o; return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.calificarEntrega(id(1), id(2), id(3), 0, "ñ".repeat(4000));
  assert.equal(opciones.method, "PUT"); assert.deepEqual(JSON.parse(opciones.body), { porcentaje: 0, retroalimentacion: "ñ".repeat(4000) });
  await assert.rejects(api.calificarEntrega(id(1), id(2), id(3), 101, ""), { estado: 400 });
});
