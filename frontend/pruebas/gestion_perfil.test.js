import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionPerfil } from "../src/gestion_perfil.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = "00000000-0000-4000-8000-000000000001";
const usuario = { id, institucion_id: "00000000-0000-4000-8000-000000000002", nombre: "Estudiante", correo: "e@ejemplo.com", roles: ["estudiantes"] };
function preparar(api = {}) {
  const vistas = [], cambios = [], permisos = [], llamadas = [];
  const control = crearGestionPerfil({ api: { obtenerPerfil: async () => ({ usuario }), actualizarNombre: async nombre => { llamadas.push(nombre); return { usuario: { id, nombre } }; }, ...api },
    mostrar: v => vistas.push(v), alCambiar: p => cambios.push(p), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, cambios, permisos, llamadas };
}
test("Consulta el perfil y guarda el nombre normalizado", async () => {
  const p = preparar(); assert.equal(await p.control.abrir(), true); assert.equal(p.vistas.at(-1).perfil.correo, usuario.correo);
  assert.equal(await p.control.guardar("  Nuevo nombre  "), true); assert.deepEqual(p.llamadas, ["Nuevo nombre"]);
  assert.equal(p.cambios.at(-1).nombre, "Nuevo nombre"); assert.equal(p.vistas.at(-1).perfil.nombre, "Nuevo nombre");
});
test("Rechaza nombres vacios, extensos y sin cambios", async () => {
  const p = preparar(); assert.equal(await p.control.guardar("Nombre"), false); await p.control.abrir();
  for (const nombre of [" ", "x".repeat(201), null, "Estudiante"]) assert.equal(await p.control.guardar(nombre), false);
  assert.deepEqual(p.llamadas, []);
});
test("Rechaza perfiles incompletos o roles desconocidos", async () => {
  for (const cambio of [{ id: "otro" }, { institucion_id: null }, { correo: "" }, { roles: ["otro"] }, { roles: ["estudiantes", "estudiantes"] }]) {
    const p = preparar({ obtenerPerfil: async () => ({ usuario: { ...usuario, ...cambio } }) });
    assert.equal(await p.control.abrir(), false); assert.equal(p.vistas.at(-1).perfil, null); assert.deepEqual(p.cambios, []);
  }
});
test("Un recibo perdido o ajeno exige consultar antes de guardar de nuevo", async () => {
  for (const actualizarNombre of [async () => { throw new Error(); }, async () => ({ usuario: { id: "otro", nombre: "Nuevo" } }), async () => ({ usuario: { id, nombre: "Distinto" } })]) {
    const p = preparar({ actualizarNombre }); await p.control.abrir();
    assert.equal(await p.control.guardar("Nuevo"), false); assert.equal(p.vistas.at(-1).incierto, true);
    assert.equal(await p.control.guardar("Otro"), false); assert.equal(p.vistas.at(-1).perfil.nombre, "Estudiante");
    await p.control.cargar(); assert.equal(p.vistas.at(-1).incierto, false);
  }
});
test("No acepta que una actualizacion de consulta cambie la identidad", async () => {
  let distinto = false; const p = preparar({ obtenerPerfil: async () => ({ usuario: { ...usuario, id: distinto ? usuario.institucion_id : id } }) });
  await p.control.abrir(); distinto = true; assert.equal(await p.control.cargar(), false); assert.equal(p.vistas.at(-1).perfil.id, id);
});
test("Evita guardados simultaneos y descarta recibos al cerrar", async () => {
  let resolver; const p = preparar({ actualizarNombre: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(); const pendiente = p.control.guardar("Nuevo"); assert.equal(await p.control.guardar("Otro"), false);
  p.control.limpiar(); resolver({ usuario: { id, nombre: "Nuevo" } }); assert.equal(await pendiente, false);
  assert.equal(p.cambios.length, 1); assert.equal(p.vistas.at(-1).perfil, null);
});
test("Una consulta tardia no vuelve a mostrar el perfil cerrado", async () => {
  let resolver; const p = preparar({ obtenerPerfil: () => new Promise(r => { resolver = r; }) });
  const pendiente = p.control.abrir(); p.control.limpiar(); resolver({ usuario });
  assert.equal(await pendiente, false); assert.equal(p.vistas.at(-1).activa, false); assert.deepEqual(p.cambios, []);
});
test("Limpia el perfil ante perdida de acceso al consultar o guardar", async () => {
  for (const estado of [401, 403]) {
    const p = preparar({ actualizarNombre: async () => { throw { estado }; } }); await p.control.abrir(); await p.control.guardar("Nuevo");
    assert.deepEqual(p.permisos, [estado]); assert.equal(p.vistas.at(-1).perfil, null);
    const q = preparar({ obtenerPerfil: async () => { throw { estado }; } }); await q.control.abrir(); assert.deepEqual(q.permisos, [estado]);
  }
});
test("No expone referencias mutables de los roles", async () => {
  const p = preparar(); await p.control.abrir(); p.cambios[0].roles.push("docentes"); p.vistas.at(-1).perfil.roles.push("administradores");
  await p.control.guardar("Nuevo"); assert.deepEqual(p.vistas.at(-1).perfil.roles, ["estudiantes"]);
});
test("El cliente envia solo el nombre por PATCH y valida antes de solicitar", async () => {
  const llamadas = []; const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/desarrollo/", obtenerToken: async () => "acceso", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response(JSON.stringify({ usuario: { id, nombre: "Nuevo" } }), { headers: { "content-type": "application/json" } }); } });
  for (const nombre of [null, " ", "x".repeat(201)]) await assert.rejects(api.actualizarNombre(nombre), e => e.estado === 400);
  assert.equal(llamadas.length, 0); await api.actualizarNombre("  Nuevo  ");
  assert.equal(llamadas[0].url, "https://api.ejemplo.com/desarrollo/api/usuarios/perfil"); assert.equal(llamadas[0].opciones.method, "PATCH");
  assert.deepEqual(JSON.parse(llamadas[0].opciones.body), { nombre: "Nuevo" });
});
