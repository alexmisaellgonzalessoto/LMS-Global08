import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlResultadosDocente } from "../src/control_resultados_docente.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evaluacion = { id: id(2), titulo: "Evaluacion", publicada: true };
const resultado = (n, porcentaje = 75.25) => ({ id: id(n), usuario_id: id(20), nombre: "Estudiante", porcentaje,
  iniciado_en: "2026-12-01T12:00:00Z", finalizado_en: "2026-12-01T13:00:00Z" });
function preparar(listarResultados) {
  const vistas = [], permisos = [];
  const control = crearControlResultadosDocente({ api: { listarResultados }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos };
}
test("Pagina resultados incluidos cero y decimales y descarta campos ajenos a la vista", async () => {
  const consultas = [];
  const p = preparar(async (curso, evaluacion, cursor) => { consultas.push([curso, evaluacion, cursor]);
    return cursor ? { resultados: [resultado(4)], siguiente: null } : { resultados: [{ ...resultado(3, 0), privado: "secreto" }], siguiente: id(3) };
  });
  assert.equal(await p.control.abrir(id(1), evaluacion, ["docentes"]), true);
  await p.control.cargar();
  assert.deepEqual(p.vistas.at(-1).resultados.map(r => r.porcentaje), [0, 75.25]);
  assert.deepEqual(consultas[1], [id(1), id(2), id(3)]);
  assert.equal(JSON.stringify(p.vistas).includes("secreto"), false);
});
test("Distingue una evaluacion abierta de un listado vacio y permite actualizar despues del cierre", async () => {
  let veces = 0;
  const p = preparar(async () => { if (++veces === 1) throw { estado: 409 }; return { resultados: [], siguiente: null }; });
  await p.control.abrir(id(1), evaluacion, ["docentes"]); assert.equal(p.vistas.at(-1).estado, "pendiente");
  assert.equal(await p.control.cargar(true), true); assert.equal(p.vistas.at(-1).estado, "vacia");
});
test("Rechaza notas, fechas y cursores incoherentes conservando los resultados anteriores", async () => {
  for (const datos of [{ resultados: [resultado(3)], siguiente: null },
    { resultados: [{ ...resultado(4), porcentaje: 101 }], siguiente: null },
    { resultados: [{ ...resultado(4), finalizado_en: null }], siguiente: null },
    { resultados: [resultado(4)], siguiente: id(9) }]) {
    let veces = 0;
    const p = preparar(async () => ++veces === 1 ? { resultados: [resultado(3)], siguiente: id(3) } : datos);
    await p.control.abrir(id(1), evaluacion, ["docentes"]); assert.equal(await p.control.cargar(), false);
    assert.equal(p.vistas.at(-1).resultados.length, 1);
  }
});
test("No consulta sin rol autorizado ni borradores y descarta respuestas al cerrar la vista", async () => {
  let resolver, veces = 0;
  const p = preparar(() => { veces++; return new Promise(r => { resolver = r; }); });
  assert.equal(await p.control.abrir(id(1), evaluacion, ["estudiantes"]), false);
  assert.equal(await p.control.abrir(id(1), { ...evaluacion, publicada: false }, ["docentes"]), false);
  assert.equal(veces, 0);
  const proceso = p.control.abrir(id(1), evaluacion, ["docentes"]);
  assert.equal(await p.control.cargar(), false); p.control.limpiar(); resolver({ resultados: [resultado(3)], siguiente: null });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("Perder permisos limpia los resultados y avisa al control de acceso", async () => {
  for (const estado of [401, 403]) {
    const p = preparar(async () => { throw { estado }; }); await p.control.abrir(id(1), evaluacion, ["administradores"]);
    assert.deepEqual(p.permisos, [estado]); assert.equal(p.vistas.at(-1).activa, false);
  }
});
test("La API consulta por GET con curso, evaluacion y cursor validados", async () => {
  const consultas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    consultas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.listarResultados(id(1), id(2), id(3));
  assert.equal(consultas[0].url, `https://api.ejemplo.com/etapa/api/evaluaciones/cursos/${id(1)}/${id(2)}/resultados?despues=${id(3)}`);
  assert.equal(consultas[0].opciones.method, "GET"); assert.equal(consultas[0].opciones.body, undefined);
  await assert.rejects(api.listarResultados(id(1), "otro"), { estado: 400 }); assert.equal(consultas.length, 1);
});
