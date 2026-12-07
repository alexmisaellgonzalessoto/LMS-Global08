import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionInscripciones } from "../src/gestion_inscripciones.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const curso = { id: id(1), nombre: "Curso" };
const usuario = n => ({ id: id(n), nombre: "Participante", correo: "participante@ejemplo.com", activo: true });
function preparar(cambios = {}) {
  const vistas = [], permisos = [], llamadas = [];
  const control = crearGestionInscripciones({ api: { listarUsuarios: async () => ({ usuarios: [usuario(2)], siguiente: null }),
    inscribirParticipante: async (...args) => { llamadas.push(args); return { participante: { curso_id: args[0], usuario_id: args[1], rol: args[2] } }; }, ...cambios },
    mostrar: v => vistas.push(v), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos, llamadas };
}
test("Inscribe con el rol elegido solo despues de confirmar curso y usuario", async () => {
  for (const rol of ["estudiantes", "docentes"]) {
    const p = preparar(); await p.control.abrir(curso, ["administradores"]);
    assert.equal(p.control.elegir(id(2), rol), true);
    assert.equal(await p.control.inscribir(false), false);
    assert.equal(await p.control.inscribir(true), true);
    assert.deepEqual(p.llamadas, [[id(1), id(2), rol]]); assert.equal(p.vistas.at(-1).seleccion, null);
  }
});
test("Pagina usuarios y rechaza los inactivos, ajenos al listado o roles no academicos", async () => {
  const p = preparar({ listarUsuarios: async cursor => cursor ? { usuarios: [{ ...usuario(3), activo: false }], siguiente: null }
    : { usuarios: [usuario(2)], siguiente: id(2) } });
  await p.control.abrir(curso, ["responsables_institucion"]); await p.control.cargar();
  assert.deepEqual(p.vistas.at(-1).usuarios.map(u => u.id), [id(2), id(3)]);
  assert.equal(p.control.elegir(id(3), "estudiantes"), false); assert.equal(p.control.elegir(id(9), "docentes"), false);
  assert.equal(p.control.elegir(id(2), "administradores"), false);
});
test("Un conflicto conserva la seleccion y un recibo ajeno no confirma la inscripcion", async () => {
  for (const inscribirParticipante of [async () => { throw { estado: 409 }; }, async () => ({ participante: { curso_id: id(9), usuario_id: id(2), rol: "estudiantes" } })]) {
    const p = preparar({ inscribirParticipante }); await p.control.abrir(curso, ["administradores"]); p.control.elegir(id(2), "estudiantes");
    assert.equal(await p.control.inscribir(true), false); assert.equal(p.vistas.at(-1).seleccion.id, id(2));
  }
});
test("Evita solicitudes simultaneas y descarta recibos al cambiar de curso o cerrar sesion", async () => {
  let resolver;
  const p = preparar({ inscribirParticipante: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(curso, ["administradores"]); p.control.elegir(id(2), "estudiantes");
  const proceso = p.control.inscribir(true); assert.equal(await p.control.inscribir(true), false);
  p.control.limpiar(); resolver({ participante: { curso_id: id(1), usuario_id: id(2), rol: "estudiantes" } });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false);
});
test("No consulta sin permiso y limpia el listado cuando el servidor rechaza el acceso", async () => {
  let consultas = 0;
  const p = preparar({ listarUsuarios: async () => { consultas++; throw { estado: 403 }; } });
  assert.equal(await p.control.abrir(curso, ["docentes"]), false); assert.equal(consultas, 0);
  await p.control.abrir(curso, ["administradores"]); assert.deepEqual(p.permisos, [403]); assert.deepEqual(p.vistas.at(-1).usuarios, []);
});
test("La API consulta usuarios y envia solo el rol en el PUT de inscripcion", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.listarUsuarios(id(2)); await api.inscribirParticipante(id(1), id(2), "estudiantes");
  assert.ok(llamadas[0].url.endsWith(`/api/usuarios?despues=${id(2)}`));
  assert.ok(llamadas[1].url.endsWith(`/cursos/${id(1)}/participantes/${id(2)}`)); assert.equal(llamadas[1].opciones.method, "PUT");
  assert.deepEqual(JSON.parse(llamadas[1].opciones.body), { rol: "estudiantes" });
  await assert.rejects(api.inscribirParticipante(id(1), id(2), "administradores"), { estado: 400 }); assert.equal(llamadas.length, 2);
});
