import { test } from "node:test";
import assert from "node:assert/strict";
import { crearConsultaUsuarios } from "../src/consulta_usuarios.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = "00000000-0000-4000-8000-000000000001";
const usuario = { id, nombre: "Participante", correo: "p@ejemplo.com", activo: true, roles: ["estudiantes"] };
async function preparar(api = {}) {
  const vistas = [], llamadas = [], permisos = [];
  const control = crearConsultaUsuarios({ api: { listarUsuarios: async () => ({ usuarios: [usuario], siguiente: null }), consultarUsuario: async () => ({ usuario }),
    cambiarRolesUsuario: async (...args) => { llamadas.push(args); return { usuario: { id, roles: [...args[1]].reverse() } }; }, ...api },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  await control.abrir(["responsables_institucion"]); await control.consultar(id); return { control, vistas, llamadas, permisos };
}
test("Asigna ambos roles o retira los roles solo despues de confirmar", async () => {
  for (const roles of [["estudiantes", "docentes"], []]) {
    const p = await preparar(); assert.equal(p.control.prepararRoles(roles), true);
    assert.equal(await p.control.cambiarRoles(false), false); assert.deepEqual(p.llamadas, []);
    assert.equal(await p.control.cambiarRoles(true), true); assert.deepEqual(p.vistas.at(-1).detalle.roles, [...roles].sort());
    assert.equal(p.vistas.at(-1).incierto, false);
  }
});
test("Rechaza privilegios administrativos, duplicados y cambios sin diferencia", async () => {
  const p = await preparar();
  for (const roles of [["administradores"], ["responsables_institucion"], ["docentes", "docentes"], ["estudiantes"], null]) assert.equal(p.control.prepararRoles(roles), false);
  assert.equal(await p.control.cambiarRoles(true), false);
  for (const rol of ["administradores", "responsables_institucion"]) {
    const protegido = await preparar({ consultarUsuario: async () => ({ usuario: { ...usuario, roles: [rol] } }) });
    assert.equal(protegido.control.prepararRoles(["docentes"]), false);
  }
});
test("No confunde una confirmacion de estado con una de roles", async () => {
  const p = await preparar(); p.control.prepararRoles(["docentes"]);
  assert.equal(await p.control.cambiarEstado(true), false); p.control.cancelarCambio(); assert.equal(await p.control.cambiarRoles(true), false);
  p.control.prepararCambio(); assert.equal(await p.control.cambiarRoles(true), false);
});
test("Copia los roles de entrada y de la vista para proteger la confirmacion", async () => {
  const p = await preparar(), roles = ["docentes"]; p.control.prepararRoles(roles); roles.push("administradores");
  p.vistas.at(-1).cambio.roles.push("administradores"); await p.control.cambiarRoles(true);
  assert.deepEqual(p.llamadas, [[id, ["docentes"]]]);
});
test("Un recibo perdido, ajeno o incorrecto bloquea cambios hasta consultar", async () => {
  for (const cambiarRolesUsuario of [async () => { throw new Error(); }, async () => ({ usuario: { id: "otro", roles: ["docentes"] } }), async () => ({ usuario: { id, roles: ["administradores"] } })]) {
    const p = await preparar({ cambiarRolesUsuario }); p.control.prepararRoles(["docentes"]);
    assert.equal(await p.control.cambiarRoles(true), false); assert.equal(p.vistas.at(-1).incierto, true);
    assert.deepEqual(p.vistas.at(-1).detalle.roles, ["estudiantes"]); assert.equal(p.control.prepararCambio(), false);
    await p.control.consultar(id); assert.equal(p.control.prepararRoles(["docentes"]), true);
  }
});
test("Evita solicitudes simultaneas y descarta respuestas al cerrar", async () => {
  let resolver;
  const p = await preparar({ cambiarRolesUsuario: () => new Promise(r => { resolver = r; }) });
  p.control.prepararRoles(["docentes"]); const pendiente = p.control.cambiarRoles(true);
  assert.equal(await p.control.cambiarRoles(true), false); assert.equal(p.control.cancelarCambio(), false);
  p.control.limpiar(); resolver({ usuario: { id, roles: ["docentes"] } }); assert.equal(await pendiente, false);
  assert.equal(p.vistas.at(-1).detalle, null);
});
test("Limpia datos si se pierde el permiso durante la asignacion", async () => {
  for (const estado of [401, 403]) {
    const p = await preparar({ cambiarRolesUsuario: async () => { throw { estado }; } }); p.control.prepararRoles([]);
    await p.control.cambiarRoles(true); assert.deepEqual(p.permisos, [estado]); assert.deepEqual(p.vistas.at(-1).usuarios, []);
  }
});
test("El cliente valida roles y envia exclusivamente el arreglo por PUT", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/desarrollo/", obtenerToken: async () => "acceso", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response(JSON.stringify({ usuario: { id, roles: [] } }), { headers: { "content-type": "application/json" } }); } });
  for (const roles of [["administradores"], ["docentes", "docentes"], null]) await assert.rejects(api.cambiarRolesUsuario(id, roles), e => e.estado === 400);
  await assert.rejects(api.cambiarRolesUsuario("../otro", []), e => e.estado === 400); assert.equal(llamadas.length, 0);
  await api.cambiarRolesUsuario(id, []); assert.equal(llamadas[0].url, `https://api.ejemplo.com/desarrollo/api/usuarios/${id}/roles`);
  assert.equal(llamadas[0].opciones.method, "PUT"); assert.deepEqual(JSON.parse(llamadas[0].opciones.body), { roles: [] });
});
