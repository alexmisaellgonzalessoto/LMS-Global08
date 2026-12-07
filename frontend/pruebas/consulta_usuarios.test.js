import { test } from "node:test";
import assert from "node:assert/strict";
import { crearConsultaUsuarios } from "../src/consulta_usuarios.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const usuario = n => ({ id: id(n), nombre: "Usuario", correo: "usuario@ejemplo.com", activo: n !== 2 });
function preparar(api = {}) {
  const vistas = [], permisos = [];
  const control = crearConsultaUsuarios({ api: { listarUsuarios: async () => ({ usuarios: [usuario(1)], siguiente: null }),
    consultarUsuario: async identificador => ({ usuario: { ...usuario(1), id: identificador, roles: ["docentes"] } }), ...api },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos };
}
test("Consulta usuarios activos e inactivos por paginas y muestra sus roles", async () => {
  const p = preparar({ listarUsuarios: async cursor => cursor ? { usuarios: [usuario(2)], siguiente: null } : { usuarios: [usuario(1)], siguiente: id(1) } });
  await p.control.abrir(["responsables_institucion"]); await p.control.cargar();
  assert.equal(p.vistas.at(-1).usuarios.length, 2); assert.equal(p.vistas.at(-1).usuarios[1].activo, false);
  assert.equal(await p.control.consultar(id(2)), true); assert.deepEqual(p.vistas.at(-1).detalle.roles, ["docentes"]);
  p.vistas.at(-1).detalle.roles.push("administradores");
  await p.control.consultar(id(1)); assert.deepEqual(p.vistas.at(-1).detalle.roles, ["docentes"]);
});
test("Impide consultas sin permiso y usuarios que no pertenecen al listado", async () => {
  const p = preparar(); assert.equal(await p.control.abrir(["docentes"]), false);
  assert.equal(p.vistas.at(-1).activa, false); await p.control.abrir(["administradores"]);
  assert.equal(await p.control.consultar(id(8)), false);
});
test("Rechaza detalles ajenos, roles desconocidos y duplicados", async () => {
  for (const cambio of [{ id: id(9) }, { roles: ["otro"] }, { roles: ["docentes", "docentes"] }, { activo: "si" }]) {
    const p = preparar({ consultarUsuario: async () => ({ usuario: { ...usuario(1), roles: [], ...cambio } }) });
    await p.control.abrir(["administradores"]); assert.equal(await p.control.consultar(id(1)), false);
    assert.equal(p.vistas.at(-1).detalle, null);
  }
});
test("Rechaza paginas desordenadas y conserva datos para reintentar", async () => {
  let invalida = true;
  const p = preparar({ listarUsuarios: async cursor => cursor ? { usuarios: [usuario(invalida ? 1 : 2)], siguiente: null } : { usuarios: [usuario(1)], siguiente: id(1) } });
  await p.control.abrir(["administradores"]); assert.equal(await p.control.cargar(), false);
  assert.equal(p.vistas.at(-1).usuarios.length, 1); invalida = false; assert.equal(await p.control.cargar(), true);
});
test("Descarta detalles pendientes al cerrar y evita consultas simultaneas", async () => {
  let resolver;
  const p = preparar({ consultarUsuario: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(["administradores"]); const pendiente = p.control.consultar(id(1));
  assert.equal(await p.control.consultar(id(1)), false); p.control.limpiar();
  resolver({ usuario: { ...usuario(1), roles: [] } }); assert.equal(await pendiente, false);
  assert.equal(p.vistas.at(-1).detalle, null); assert.equal(p.vistas.at(-1).activa, false);
});
test("Borra usuarios y comunica la perdida de permiso", async () => {
  for (const estado of [401, 403]) {
    const p = preparar({ consultarUsuario: async () => { throw { estado }; } });
    await p.control.abrir(["administradores"]); await p.control.consultar(id(1));
    assert.deepEqual(p.permisos, [estado]); assert.deepEqual(p.vistas.at(-1).usuarios, []);
  }
});
test("Actualizar reinicia paginas y limpia el detalle despues de una respuesta valida", async () => {
  const p = preparar(); await p.control.abrir(["administradores"]); await p.control.consultar(id(1));
  await p.control.cargar(true); assert.equal(p.vistas.at(-1).detalle, null); assert.equal(p.vistas.at(-1).usuarios.length, 1);
});
test("El cliente valida el identificador antes de solicitar un usuario", async () => {
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com", obtenerToken: async () => "token" });
  await assert.rejects(api.consultarUsuario("../perfil"), e => e.estado === 400);
});
test("Consulta el detalle por GET conservando la etapa y el acceso institucional", async () => {
  const peticiones = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/desarrollo/", obtenerToken: async () => "acceso",
    solicitar: async (url, opciones) => { peticiones.push({ url, opciones }); return new Response(JSON.stringify({ usuario: usuario(1) }), { headers: { "content-type": "application/json" } }); } });
  await api.consultarUsuario(id(1));
  assert.equal(peticiones[0].url, `https://api.ejemplo.com/desarrollo/api/usuarios/${id(1)}`);
  assert.equal(peticiones[0].opciones.method, "GET");
  assert.equal(peticiones[0].opciones.headers.Authorization, "Bearer acceso");
  assert.equal(peticiones[0].opciones.body, undefined);
});
