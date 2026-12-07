import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionClases } from "../src/gestion_clases.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const campos = { titulo: "Clase", descripcion: "Indicaciones", inicio: "2030-01-01T10:00", fin: "2030-01-01T11:00" };
const clase = { id: id(2), titulo: "Clase", descripcion: "Indicaciones", inicio: "2030-01-01T15:00:45.123Z", fin: "2030-01-01T16:00:45.123Z" };
function preparar(guardarClase) {
  const vistas = [], permisos = []; let cambios = 0;
  const control = crearGestionClases({ api: { guardarClase }, mostrar: v => vistas.push(v), alCambiar: () => { cambios++; }, alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, permisos, cambios: () => cambios };
}
test("Crea en horario de Peru y confirma el registro antes de permitir otra operacion", async () => {
  const p = preparar(async (curso, claseId, titulo, descripcion, inicio, fin) => {
    assert.equal(claseId, null); assert.equal(inicio, "2030-01-01T15:00:00.000Z"); assert.equal(fin, "2030-01-01T16:00:00.000Z");
    return { clase: { id: id(2), curso_id: curso, titulo, descripcion, inicio, fin } };
  });
  p.control.abrir(id(1), ["docentes"]); p.control.editar(campos);
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).clase.id, id(2));
  assert.equal(await p.control.guardar(), false); assert.equal(p.cambios(), 1);
});
test("Editar solo el texto conserva los segundos de inicio y fin", async () => {
  const p = preparar(async (curso, claseId, titulo, descripcion, inicio, fin) => {
    assert.equal(claseId, clase.id); assert.equal(inicio, clase.inicio); assert.equal(fin, clase.fin);
    return { clase: { ...clase, curso_id: curso, titulo, descripcion, inicio, fin } };
  });
  p.control.abrir(id(1), ["administradores"], clase); p.control.editar({ ...campos, titulo: "Corregida" });
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).clase.titulo, "Corregida");
});
test("Rechaza horarios incoherentes, fechas imposibles y roles no autorizados", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; });
  assert.equal(p.control.abrir(id(1), ["estudiantes"]), false);
  p.control.abrir(id(1), ["docentes"]);
  for (const fin of [campos.inicio, "2030-01-01T09:00", "2030-02-30T11:00"]) {
    p.control.editar({ ...campos, fin }); assert.equal(await p.control.guardar(), false);
  }
  assert.equal(llamadas, 0);
});
test("Una respuesta perdida conserva los datos sin duplicar la creacion y perder permisos limpia el formulario", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; throw new Error(); });
  p.control.abrir(id(1), ["docentes"]); p.control.editar(campos);
  assert.equal(await p.control.guardar(), false); assert.equal(await p.control.guardar(), false); assert.equal(llamadas, 1);
  assert.equal(p.vistas.at(-1).borrador.titulo, campos.titulo);
  const q = preparar(async () => { throw { estado: 403 }; }); q.control.abrir(id(1), ["docentes"]); q.control.editar(campos);
  await q.control.guardar(); assert.deepEqual(q.permisos, [403]); assert.equal(q.vistas.at(-1).activa, false);
});
test("Cambiar de curso o cerrar sesion descarta confirmaciones tardias", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  p.control.abrir(id(1), ["docentes"]); p.control.editar(campos); const proceso = p.control.guardar();
  assert.equal(await p.control.guardar(), false); p.control.limpiar(); resolver({ clase: { ...clase, curso_id: id(1) } });
  assert.equal(await proceso, false); assert.equal(p.cambios(), 0);
});
test("La API diferencia POST y PUT y envia solo los campos permitidos", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.guardarClase(id(1), null, clase.titulo, clase.descripcion, clase.inicio, clase.fin);
  await api.guardarClase(id(1), id(2), clase.titulo, clase.descripcion, clase.inicio, clase.fin);
  assert.equal(llamadas[0].opciones.method, "POST"); assert.equal(llamadas[1].opciones.method, "PUT");
  assert.deepEqual(Object.keys(JSON.parse(llamadas[0].opciones.body)), ["titulo", "descripcion", "inicio", "fin"]);
  await assert.rejects(api.guardarClase(id(1), id(2), "Clase", "", clase.fin, clase.inicio), { estado: 400 }); assert.equal(llamadas.length, 2);
});
