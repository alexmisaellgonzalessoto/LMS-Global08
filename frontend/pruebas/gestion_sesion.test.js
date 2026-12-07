import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionSesion } from "../src/gestion_sesion.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seleccion = estado => ({ cursoId: id(1), claseId: id(2), usuarioId: id(3), docenteId: id(3), docente: true, estado });
function preparar(responder) {
  const vistas = [], llamadas = [], permisos = []; let actualizaciones = 0;
  const control = crearGestionSesion({ mostrar: v => vistas.push(v), actualizar: async () => { actualizaciones++; },
    alPerderAcceso: e => permisos.push(e), api: { gestionarSesion: async (...args) => { llamadas.push(args); return responder(...args); } } });
  return { control, vistas, llamadas, permisos, actualizaciones: () => actualizaciones };
}
test("Programa, inicia y finaliza con confirmacion segun el estado autorizado", async () => {
  for (const [estado, accion, nuevo] of [["sin_sesion", "programar", "programada"], ["programada", "iniciar", "en_curso"], ["en_curso", "finalizar", "finalizada"]]) {
    const p = preparar(async () => ({ id: id(4), clase_id: id(2), docente_id: id(3), estado: nuevo }));
    p.control.seleccionar(seleccion(estado));
    if (accion === "finalizar") assert.equal(await p.control.ejecutar(accion), false);
    assert.equal(await p.control.ejecutar(accion, true), true);
    assert.deepEqual(p.llamadas, [[id(1), id(2), accion]]);
    assert.equal(p.actualizaciones(), 1);
  }
});
test("No muestra gestion a estudiantes ni a otro docente y bloquea transiciones invalidas", async () => {
  const p = preparar(async () => ({}));
  for (const cambio of [{ docente: false }, { docenteId: id(9) }, { usuarioId: "otro" }]) {
    p.control.seleccionar({ ...seleccion("programada"), ...cambio });
    assert.equal(p.vistas.at(-1).visible, false);
    assert.equal(await p.control.ejecutar("iniciar"), false);
  }
  p.control.seleccionar(seleccion("finalizada"));
  assert.equal(await p.control.ejecutar("iniciar"), false);
  assert.equal(p.llamadas.length, 0);
});
test("Un fallo o recibo ajeno exige actualizar y no repite operaciones automaticamente", async () => {
  for (const respuesta of [async () => { throw new Error(); }, async () => ({ id: id(4), clase_id: id(9), docente_id: id(3), estado: "en_curso" })]) {
    const p = preparar(respuesta); p.control.seleccionar(seleccion("programada"));
    assert.equal(await p.control.ejecutar("iniciar"), false);
    assert.equal(await p.control.ejecutar("iniciar"), false);
    assert.equal(p.llamadas.length, 1);
    assert.equal(p.actualizaciones(), 0);
  }
});
test("Cambiar de clase descarta respuestas tardias y evita el doble envio", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  p.control.seleccionar(seleccion("programada"));
  const proceso = p.control.ejecutar("iniciar");
  assert.equal(await p.control.ejecutar("iniciar"), false);
  p.control.limpiar(); resolver({ id: id(4), clase_id: id(2), docente_id: id(3), estado: "en_curso" });
  assert.equal(await proceso, false); assert.equal(p.actualizaciones(), 0);
});
test("Perder permisos avisa al control de acceso y oculta la gestion", async () => {
  const p = preparar(async () => { throw { estado: 403 }; }); p.control.seleccionar(seleccion("programada"));
  await p.control.ejecutar("iniciar"); assert.deepEqual(p.permisos, [403]); assert.equal(p.vistas.at(-1).visible, false);
});
test("La API solo admite las tres acciones y envia POST con un objeto vacio", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  for (const accion of ["programar", "iniciar", "finalizar"]) await api.gestionarSesion(id(1), id(2), accion);
  assert.ok(llamadas[0].url.endsWith("/sesion")); assert.ok(llamadas[1].url.endsWith("/sesion/inicio"));
  assert.ok(llamadas[2].url.endsWith("/sesion/finalizacion"));
  for (const l of llamadas) { assert.equal(l.opciones.method, "POST"); assert.equal(l.opciones.body, "{}"); }
  await assert.rejects(api.gestionarSesion(id(1), id(2), "borrar"), { estado: 400 });
  assert.equal(llamadas.length, 3);
});
