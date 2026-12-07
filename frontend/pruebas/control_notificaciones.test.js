import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlNotificaciones } from "../src/control_notificaciones.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const nota = (n = 1) => ({ id: id(n), titulo: "Aviso", mensaje: "Tarea publicada", creada_en: "2026-12-01T12:00:00Z", leida_en: null });
function preparar({ listar = async () => ({ notificaciones: [nota()], siguiente: null }), marcar = async () => ({ ...nota(), leida_en: "2026-12-01T13:00:00Z" }) } = {}) {
  const vistas = [], permisos = [], llamadas = [];
  const control = crearControlNotificaciones({ api: {
    listarNotificaciones: async cursor => { llamadas.push(["listar", cursor]); return listar(cursor); },
    marcarNotificacionLeida: async id => { llamadas.push(["marcar", id]); return marcar(id); }
  }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos, llamadas };
}
test("Lista avisos, cuenta los consultados sin leer y confirma la lectura", async () => {
  const p = preparar(); await p.control.abrir();
  assert.equal(p.vistas.at(-1).sinLeerConsultadas, 1);
  assert.equal(await p.control.marcarLeida(id(1)), true);
  assert.equal(p.vistas.at(-1).sinLeerConsultadas, 0);
  assert.equal(await p.control.marcarLeida(id(1)), false);
  assert.equal(await p.control.marcarLeida(id(9)), false);
  assert.equal(p.llamadas.length, 2);
});
test("Pagina por el cursor del backend y actualizar sustituye el listado", async () => {
  let recargas = 0;
  const p = preparar({ listar: async cursor => cursor ? { notificaciones: [nota(2)], siguiente: null }
    : { notificaciones: [nota(++recargas === 1 ? 9 : 3)], siguiente: recargas === 1 ? id(9) : null } });
  await p.control.abrir(); await p.control.cargar();
  assert.deepEqual(p.vistas.at(-1).notificaciones.map(n => n.id), [id(9), id(2)]);
  await p.control.cargar(true);
  assert.deepEqual(p.vistas.at(-1).notificaciones.map(n => n.id), [id(3)]);
});
test("Un fallo de lectura mantiene sin leer el aviso y no se reintenta automaticamente", async () => {
  const p = preparar({ marcar: async () => { throw new Error("privado"); } });
  await p.control.abrir(); assert.equal(await p.control.marcarLeida(id(1)), false);
  assert.equal(p.vistas.at(-1).sinLeerConsultadas, 1);
  assert.equal(p.llamadas.filter(c => c[0] === "marcar").length, 1);
  assert.equal(JSON.stringify(p.vistas).includes("privado"), false);
});
test("Rechaza paginas duplicadas, cursores incoherentes y recibos ajenos", async () => {
  for (const datos of [{ notificaciones: [nota(), nota()], siguiente: null },
    { notificaciones: [nota()], siguiente: id(9) }, { notificaciones: [{ ...nota(), creada_en: "invalido" }], siguiente: null }]) {
    const p = preparar({ listar: async () => datos });
    assert.equal(await p.control.abrir(), false); assert.deepEqual(p.vistas.at(-1).notificaciones, []);
  }
  const p = preparar({ marcar: async () => ({ ...nota(9), leida_en: "2026-12-01T13:00:00Z" }) });
  await p.control.abrir(); assert.equal(await p.control.marcarLeida(id(1)), false);
  assert.equal(p.vistas.at(-1).sinLeerConsultadas, 1);
});
test("Cerrar sesion descarta respuestas tardias y bloquea solicitudes simultaneas", async () => {
  let resolver;
  const p = preparar({ listar: () => new Promise(r => { resolver = r; }) });
  const proceso = p.control.abrir(); assert.equal(await p.control.cargar(), false);
  p.control.limpiar(); resolver({ notificaciones: [nota()], siguiente: null });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("Perder permisos borra los avisos de la cuenta", async () => {
  for (const estado of [401, 403]) {
    const p = preparar({ marcar: async () => { throw { estado }; } }); await p.control.abrir();
    await p.control.marcarLeida(id(1));
    assert.deepEqual(p.permisos, [estado]); assert.deepEqual(p.vistas.at(-1).notificaciones, []);
  }
});
test("La API consulta por GET y marca por PUT con objeto vacio y sin destinatario", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.listarNotificaciones(id(1)); await api.marcarNotificacionLeida(id(1));
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/notificaciones?despues=${id(1)}`);
  assert.equal(llamadas[0].opciones.method, "GET");
  assert.equal(llamadas[1].opciones.method, "PUT"); assert.equal(llamadas[1].opciones.body, "{}");
  await assert.rejects(api.marcarNotificacionLeida("otro"), { estado: 400 });
  assert.equal(llamadas.length, 2);
});
