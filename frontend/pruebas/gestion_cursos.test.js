import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionCursos } from "../src/gestion_cursos.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = "00000000-0000-4000-8000-000000000001";
const campos = { codigo: "mat-01", nombre: "Matematica", descripcion: "Contenido" };
const registro = { id, codigo: "MAT-01", nombre: "Matematica", descripcion: "Contenido", activo: true };
function preparar(crearCurso = async () => ({ curso: registro })) {
  const vistas = [], permisos = []; let actualizaciones = 0;
  const control = crearGestionCursos({ api: { crearCurso }, mostrar: v => vistas.push(v), alCambiar: () => { actualizaciones++; }, alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos, actualizaciones: () => actualizaciones };
}
test("Crea un curso y confirma el codigo normalizado sin incluir campos internos", async () => {
  const p = preparar(async (...args) => { assert.deepEqual(args, [campos.codigo, campos.nombre, campos.descripcion]); return { curso: { ...registro, interno: "secreto" } }; });
  p.control.abrir(["responsables_institucion"]); p.control.editar(campos);
  assert.equal(await p.control.crear(), true); assert.equal(p.vistas.at(-1).curso.codigo, "MAT-01");
  assert.equal(JSON.stringify(p.vistas).includes("secreto"), false); assert.equal(p.actualizaciones(), 1);
  assert.equal(await p.control.crear(), false);
});
test("No permite crear cursos a docentes ni estudiantes ni enviar datos invalidos", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; });
  for (const roles of [["docentes"], ["estudiantes"], []]) { assert.equal(p.control.abrir(roles), false); assert.equal(await p.control.crear(), false); }
  p.control.abrir(["administradores"]); p.control.editar({ ...campos, codigo: "CON ESPACIO" });
  assert.equal(await p.control.crear(), false); assert.equal(llamadas, 0);
});
test("Un codigo duplicado conserva los datos y permite corregirlos sin reintento automatico", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; throw { estado: 409 }; });
  p.control.abrir(["administradores"]); p.control.editar(campos); assert.equal(await p.control.crear(), false);
  assert.equal(p.vistas.at(-1).puedeCrear, true); assert.deepEqual(p.vistas.at(-1).borrador, campos); assert.equal(llamadas, 1);
});
test("Una respuesta perdida bloquea duplicados y cerrar la sesion descarta recibos tardios", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; throw new Error(); }); p.control.abrir(["administradores"]); p.control.editar(campos);
  assert.equal(await p.control.crear(), false); assert.equal(await p.control.crear(), false); assert.equal(llamadas, 1);
  let resolver;
  const q = preparar(() => new Promise(r => { resolver = r; })); q.control.abrir(["administradores"]); q.control.editar(campos);
  const proceso = q.control.crear(); assert.equal(await q.control.crear(), false); q.control.limpiar(); resolver({ curso: registro });
  assert.equal(await proceso, false); assert.equal(q.vistas.at(-1).activa, false); assert.equal(q.actualizaciones(), 0);
});
test("Un recibo incoherente no confirma el curso y perder permisos limpia el borrador", async () => {
  const p = preparar(async () => ({ curso: { ...registro, codigo: "OTRO" } })); p.control.abrir(["administradores"]); p.control.editar(campos);
  assert.equal(await p.control.crear(), false); assert.equal(p.vistas.at(-1).curso, null);
  const q = preparar(async () => { throw { estado: 403 }; }); q.control.abrir(["administradores"]); q.control.editar(campos);
  await q.control.crear(); assert.deepEqual(q.permisos, [403]); assert.equal(q.vistas.at(-1).activa, false);
});
test("La API crea mediante POST sin aceptar institucion ni estado del cliente", async () => {
  let opciones;
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com", obtenerToken: () => "token", solicitar: async (_url, o) => {
    opciones = o; return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.crearCurso(campos.codigo, campos.nombre, campos.descripcion); assert.equal(opciones.method, "POST");
  assert.deepEqual(JSON.parse(opciones.body), campos);
  await assert.rejects(api.crearCurso("CON ESPACIO", campos.nombre, ""), { estado: 400 });
});
