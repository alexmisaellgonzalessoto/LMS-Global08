import { test } from "node:test";
import assert from "node:assert/strict";
import { crearConsultaUsuarios } from "../src/consulta_usuarios.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = "00000000-0000-4000-8000-000000000001";
const usuario = { id, nombre: "Participante", correo: "participante@ejemplo.com", activo: true, roles: ["estudiantes"] };
async function preparar(api = {}, roles = ["administradores"]) {
  const vistas = [], llamadas = [], permisos = [];
  const control = crearConsultaUsuarios({ api: { listarUsuarios: async () => ({ usuarios: [usuario], siguiente: null }),
    consultarUsuario: async () => ({ usuario }), cambiarEstadoUsuario: async (...args) => { llamadas.push(args); return { usuario: { id: args[0], activo: args[1] } }; }, ...api },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  await control.abrir(roles); await control.consultar(id); return { control, vistas, llamadas, permisos };
}
test("Exige confirmacion y actualiza el detalle y listado al desactivar y activar", async () => {
  const p = await preparar(); assert.equal(await p.control.cambiarEstado(true), false);
  assert.equal(p.control.prepararCambio(), true); assert.equal(await p.control.cambiarEstado(false), false); assert.deepEqual(p.llamadas, []);
  assert.equal(await p.control.cambiarEstado(true), true); assert.equal(p.vistas.at(-1).detalle.activo, false); assert.equal(p.vistas.at(-1).usuarios[0].activo, false);
  p.control.prepararCambio(); await p.control.cambiarEstado(true);
  assert.deepEqual(p.llamadas, [[id, false], [id, true]]); assert.equal(p.vistas.at(-1).detalle.activo, true);
});
test("Cancelar elimina la confirmacion sin enviar cambios", async () => {
  const p = await preparar(); p.control.prepararCambio(); p.control.cancelarCambio();
  assert.equal(await p.control.cambiarEstado(true), false); assert.deepEqual(p.llamadas, []);
});
test("No ofrece cambios para las cuentas de administracion", async () => {
  for (const rol of ["administradores", "responsables_institucion"]) {
    const p = await preparar({ consultarUsuario: async () => ({ usuario: { ...usuario, roles: [rol] } }) });
    assert.equal(p.control.prepararCambio(), false); assert.equal(await p.control.cambiarEstado(true), false);
  }
});
test("Un recibo perdido o ajeno exige consultar antes de modificar de nuevo", async () => {
  for (const cambiarEstadoUsuario of [async () => { throw new Error(); }, async () => ({ usuario: { id: "otro", activo: false } }), async () => ({ usuario: { id, activo: true } })]) {
    const p = await preparar({ cambiarEstadoUsuario }); p.control.prepararCambio();
    assert.equal(await p.control.cambiarEstado(true), false); assert.equal(p.vistas.at(-1).incierto, true);
    assert.equal(p.vistas.at(-1).detalle.activo, true); assert.equal(p.control.prepararCambio(), false);
    await p.control.consultar(id); assert.equal(p.vistas.at(-1).incierto, false); assert.equal(p.control.prepararCambio(), true);
  }
});
test("Impide duplicar cambios pendientes y descarta su respuesta al cerrar", async () => {
  let resolver;
  const p = await preparar({ cambiarEstadoUsuario: () => new Promise(r => { resolver = r; }) });
  p.control.prepararCambio(); const pendiente = p.control.cambiarEstado(true);
  assert.equal(await p.control.cambiarEstado(true), false); assert.equal(p.control.cancelarCambio(), false);
  p.control.limpiar(); resolver({ usuario: { id, activo: false } }); assert.equal(await pendiente, false);
  assert.equal(p.vistas.at(-1).detalle, null); assert.equal(p.vistas.at(-1).activa, false);
});
test("Perder el permiso durante el cambio limpia los datos", async () => {
  for (const estado of [401, 403]) {
    const p = await preparar({ cambiarEstadoUsuario: async () => { throw { estado }; } }); p.control.prepararCambio();
    await p.control.cambiarEstado(true); assert.deepEqual(p.permisos, [estado]); assert.deepEqual(p.vistas.at(-1).usuarios, []);
  }
});
test("Cambiar de detalle elimina una confirmacion anterior", async () => {
  const p = await preparar(); p.control.prepararCambio(); await p.control.consultar(id);
  assert.equal(p.vistas.at(-1).cambio, null); assert.equal(await p.control.cambiarEstado(true), false);
});
test("El cliente envia solo el estado booleano por PUT y valida antes de solicitar", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/desarrollo/", obtenerToken: async () => "acceso",
    solicitar: async (url, opciones) => { llamadas.push({ url, opciones }); return new Response(JSON.stringify({ usuario: { id, activo: false } }), { headers: { "content-type": "application/json" } }); } });
  await assert.rejects(api.cambiarEstadoUsuario("../otro", false), e => e.estado === 400);
  await assert.rejects(api.cambiarEstadoUsuario(id, "false"), e => e.estado === 400);
  assert.equal(llamadas.length, 0); await api.cambiarEstadoUsuario(id, false);
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/desarrollo/api/usuarios/${id}/estado`);
  assert.equal(llamadas[0].opciones.method, "PUT"); assert.deepEqual(JSON.parse(llamadas[0].opciones.body), { activo: false });
  assert.equal(llamadas[0].opciones.headers.Authorization, "Bearer acceso");
});
