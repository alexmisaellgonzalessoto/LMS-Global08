import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlSesion } from "../src/control_sesion.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const clase = { id: id(2), titulo: "Clase" };
const sesion = { id: id(3), clase_id: id(2), estado: "programada", creada_en: "2026-12-01T12:00:00Z", iniciada_en: null, finalizada_en: null };
function preparar(consultarSesion) {
  const vistas = [], permisos = [];
  const control = crearControlSesion({ api: { consultarSesion }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos };
}
test("Muestra los estados reales y solo los campos publicos de la sesion", async () => {
  for (const estado of ["programada", "en_curso", "finalizada"]) {
    const p = preparar(async () => ({ ...sesion, estado, privada: "secreto",
      iniciada_en: estado === "programada" ? null : "2026-12-01T13:00:00Z",
      finalizada_en: estado === "finalizada" ? "2026-12-01T14:00:00Z" : null }));
    assert.equal(await p.control.abrir(id(1), clase), true);
    assert.equal(p.vistas.at(-1).sesion.estado, estado);
    assert.equal(JSON.stringify(p.vistas).includes("secreto"), false);
  }
});
test("Rechaza sesiones de otra clase, estados desconocidos y fechas incoherentes", async () => {
  for (const cambio of [{ clase_id: id(9) }, { estado: "otro" }, { creada_en: "sinfecha" },
    { estado: "en_curso" }, { estado: "finalizada", iniciada_en: "2026-12-01T13:00:00Z", finalizada_en: "2026-12-01T11:00:00Z" }]) {
    const p = preparar(async () => ({ ...sesion, ...cambio }));
    assert.equal(await p.control.abrir(id(1), clase), false);
    assert.equal(p.vistas.at(-1).sesion, null);
  }
});
test("Actualizar no conserva el estado anterior si falla y permite reintentar", async () => {
  let veces = 0;
  const p = preparar(async () => { if (++veces === 2) throw { estado: 503 }; return sesion; });
  await p.control.abrir(id(1), clase);
  assert.equal(await p.control.consultar(), false);
  assert.equal(p.vistas.at(-1).sesion, null);
  assert.equal(await p.control.consultar(), true);
});
test("Cambiar de clase descarta respuestas tardias y bloquea consultas simultaneas", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  const proceso = p.control.abrir(id(1), clase);
  assert.equal(await p.control.consultar(), false);
  assert.equal(await p.control.abrir(id(1), clase), false);
  p.control.limpiar(); resolver(sesion);
  assert.equal(await proceso, false);
  assert.equal(p.vistas.at(-1).activa, false);
});
test("Distingue una sesion ausente y limpia el acceso al perder permisos", async () => {
  for (const estado of [401, 403, 404]) {
    const p = preparar(async () => { throw { estado }; });
    assert.equal(await p.control.abrir(id(1), clase), false);
    if (estado === 404) assert.equal(p.vistas.at(-1).estado, "no_disponible");
    else { assert.deepEqual(p.permisos, [estado]); assert.equal(p.vistas.at(-1).activa, false); }
  }
});
test("Consulta la sesion por GET autenticado sin realizar operaciones de gestion", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.consultarSesion(id(1), id(2));
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/streaming/cursos/${id(1)}/clases/${id(2)}/sesion`);
  assert.equal(llamadas[0].opciones.method, "GET");
  assert.equal(llamadas[0].opciones.body, undefined);
  await assert.rejects(api.consultarSesion(id(1), "otro"), { estado: 400 });
  assert.equal(llamadas.length, 1);
});
