import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlRevision } from "../src/control_revision.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tarea = { id: id(2), titulo: "Tarea" };
const entrega = n => ({ id: id(n), usuario_id: id(20), nombre: "Estudiante", contenido: "Mi respuesta", entregada_en: "2026-12-01T12:00:00Z" });
function preparar(listarEntregas) {
  const vistas = [], permisos = [];
  const control = crearControlRevision({ api: { listarEntregas }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos };
}
test("Lista y pagina las entregas de la tarea, sin exponer campos adicionales", async () => {
  const consultas = [];
  const p = preparar(async (curso, tarea, cursor) => { consultas.push([curso, tarea, cursor]); return cursor
    ? { entregas: [entrega(4)], siguiente: null } : { entregas: [{ ...entrega(3), privado: "secreto" }], siguiente: id(3) }; });
  assert.equal(await p.control.abrir(id(1), tarea, ["docentes"]), true);
  assert.equal(await p.control.cargar(), true);
  assert.deepEqual(p.vistas.at(-1).entregas.map(e => e.id), [id(3), id(4)]);
  assert.deepEqual(consultas[1], [id(1), id(2), id(3)]);
  assert.equal(JSON.stringify(p.vistas).includes("secreto"), false);
});
test("No consulta sin rol autorizado y descarta solicitudes tardias al cerrar la revision", async () => {
  let resolver, veces = 0;
  const p = preparar(() => { veces++; return new Promise(r => { resolver = r; }); });
  assert.equal(await p.control.abrir(id(1), tarea, ["estudiantes"]), false); assert.equal(veces, 0);
  const proceso = p.control.abrir(id(1), tarea, ["docentes"]);
  assert.equal(await p.control.cargar(), false);
  p.control.limpiar(); resolver({ entregas: [entrega(3)], siguiente: null });
  assert.equal(await proceso, false); assert.deepEqual(p.vistas.at(-1).entregas, []);
});
test("Conserva la pagina al fallar y rechaza entregas duplicadas o invalidas", async () => {
  for (const pagina of [{ entregas: [entrega(3)], siguiente: null }, { entregas: [{ ...entrega(4), contenido: "" }], siguiente: null },
    { entregas: [entrega(4)], siguiente: id(9) }]) {
    let veces = 0;
    const p = preparar(async () => ++veces === 1 ? { entregas: [entrega(3)], siguiente: id(3) } : pagina);
    await p.control.abrir(id(1), tarea, ["docentes"]);
    assert.equal(await p.control.cargar(), false);
    assert.deepEqual(p.vistas.at(-1).entregas, [entrega(3)]);
  }
});
test("Permite actualizar y diferencia los permisos perdidos del listado vacio", async () => {
  let veces = 0;
  const p = preparar(async () => ({ entregas: ++veces === 1 ? [entrega(3)] : [], siguiente: null }));
  await p.control.abrir(id(1), tarea, ["administradores"]); await p.control.cargar(true);
  assert.equal(p.vistas.at(-1).estado, "vacia");
  for (const estado of [401, 403, 404]) {
    const q = preparar(async () => { throw { estado }; }); await q.control.abrir(id(1), tarea, ["docentes"]);
    if (estado === 404) assert.equal(q.vistas.at(-1).estado, "no_disponible");
    else { assert.deepEqual(q.permisos, [estado]); assert.equal(q.vistas.at(-1).activa, false); }
  }
});
test("La API consulta entregas por GET sin identidades en el cuerpo y valida el cursor", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.listarEntregas(id(1), id(2), id(3));
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/tareas/cursos/${id(1)}/${id(2)}/entregas?despues=${id(3)}`);
  assert.equal(llamadas[0].opciones.method, "GET"); assert.equal(llamadas[0].opciones.body, undefined);
  await assert.rejects(api.listarEntregas(id(1), id(2), "otro"), { estado: 400 }); assert.equal(llamadas.length, 1);
});
