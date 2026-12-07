import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionInscripciones } from "../src/gestion_inscripciones.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const curso = { id: id(1), nombre: "Curso" };
function preparar(retirarParticipante = async () => ({}), activo = true) {
  const vistas = [], llamadas = [], permisos = [];
  const control = crearGestionInscripciones({ api: {
    listarUsuarios: async () => ({ usuarios: [{ id: id(2), nombre: "Participante", correo: "persona@ejemplo.com", activo }], siguiente: null }),
    retirarParticipante: async (...args) => { llamadas.push(args); return retirarParticipante(...args); }
  }, mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, llamadas, permisos };
}
test("El retiro exige elegir el usuario del listado y confirmar la accion", async () => {
  const p = preparar(); await p.control.abrir(curso, ["administradores"]);
  assert.equal(p.control.elegir(id(9), "retirar"), false);
  assert.equal(p.control.elegir(id(2), "retirar"), true);
  assert.equal(await p.control.inscribir(false), false); assert.equal(p.llamadas.length, 0);
  assert.equal(await p.control.inscribir(true), true);
  assert.deepEqual(p.llamadas, [[id(1), id(2)]]); assert.equal(p.vistas.at(-1).seleccion, null);
  assert.match(p.vistas.at(-1).mensaje, /Retiro confirmado/);
});
test("Permite retirar inscripciones de usuarios inactivos sin habilitar su inscripcion", async () => {
  const p = preparar(undefined, false); await p.control.abrir(curso, ["responsables_institucion"]);
  assert.equal(p.control.elegir(id(2), "estudiantes"), false);
  assert.equal(p.control.elegir(id(2), "retirar"), true); assert.equal(await p.control.inscribir(true), true);
});
test("Una respuesta perdida conserva la seleccion y no confirma ni repite el retiro", async () => {
  const p = preparar(async () => { throw new Error("detalle privado"); });
  await p.control.abrir(curso, ["administradores"]); p.control.elegir(id(2), "retirar");
  assert.equal(await p.control.inscribir(true), false); assert.equal(p.llamadas.length, 1);
  assert.equal(p.vistas.at(-1).seleccion.id, id(2)); assert.equal(p.vistas.at(-1).estado, "error");
  assert.equal(JSON.stringify(p.vistas).includes("detalle privado"), false);
});
test("Cerrar la vista descarta respuestas tardias y bloquea retiros simultaneos", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  await p.control.abrir(curso, ["administradores"]); p.control.elegir(id(2), "retirar");
  const proceso = p.control.inscribir(true); assert.equal(await p.control.inscribir(true), false);
  p.control.limpiar(); resolver({}); assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("Perder permisos oculta la gestion sin mostrar un retiro confirmado", async () => {
  const p = preparar(async () => { throw { estado: 403 }; });
  await p.control.abrir(curso, ["administradores"]); p.control.elegir(id(2), "retirar");
  assert.equal(await p.control.inscribir(true), false); assert.deepEqual(p.permisos, [403]); assert.equal(p.vistas.at(-1).activa, false);
});
test("La API acepta exactamente 204 para DELETE sin cuerpo y conserva la exigencia JSON en GET", async () => {
  const llamadas = [];
  let respuesta = () => new Response(null, { status: 204 });
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return respuesta();
  } });
  assert.deepEqual(await api.retirarParticipante(id(1), id(2)), {});
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/academico/cursos/${id(1)}/participantes/${id(2)}`);
  assert.equal(llamadas[0].opciones.method, "DELETE"); assert.equal(llamadas[0].opciones.body, undefined);
  await assert.rejects(api.listarUsuarios(), { estado: 502 });
  respuesta = () => new Response("{}", { headers: { "Content-Type": "application/json" } });
  await assert.rejects(api.retirarParticipante(id(1), id(2)), { estado: 502 });
  await assert.rejects(api.retirarParticipante(id(1), "otro"), { estado: 400 }); assert.equal(llamadas.length, 3);
});
