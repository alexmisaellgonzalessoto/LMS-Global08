import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionEvaluaciones } from "../src/gestion_evaluaciones.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const campos = { titulo: "Evaluacion", descripcion: "Indicaciones", abre_en: "2030-01-01T10:00", cierra_en: "2030-01-01T11:00" };
const evaluacion = { id: id(2), publicada: false, titulo: "Evaluacion", descripcion: "Indicaciones", abre_en: "2030-01-01T15:00:45.123Z", cierra_en: "2030-01-01T16:00:45.123Z" };
function preparar(guardarEvaluacion) {
  const vistas = [], permisos = []; let cambios = 0;
  const control = crearGestionEvaluaciones({ api: { guardarEvaluacion }, mostrar: v => vistas.push(v), alCambiar: () => { cambios++; }, alPerderAcceso: e => permisos.push(e), reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, permisos, cambios: () => cambios };
}
test("Crea en horario de Peru y confirma el registro antes de permitir otra operacion", async () => {
  const p = preparar(async (curso, evaluacionId, titulo, descripcion, abre_en, cierra_en) => {
    assert.equal(evaluacionId, null); assert.equal(abre_en, "2030-01-01T15:00:00.000Z"); assert.equal(cierra_en, "2030-01-01T16:00:00.000Z");
    return { evaluacion: { id: id(2), curso_id: curso, publicada: false, titulo, descripcion, abre_en, cierra_en } };
  });
  p.control.abrir(id(1), ["docentes"]); p.control.editar(campos);
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).evaluacion.id, id(2));
  assert.equal(await p.control.guardar(), false); assert.equal(p.cambios(), 1);
});
test("Editar solo el texto conserva los segundos de abre_en y cierra_en", async () => {
  const p = preparar(async (curso, evaluacionId, titulo, descripcion, abre_en, cierra_en) => {
    assert.equal(evaluacionId, evaluacion.id); assert.equal(abre_en, evaluacion.abre_en); assert.equal(cierra_en, evaluacion.cierra_en);
    return { evaluacion: { ...evaluacion, curso_id: curso, titulo, descripcion, abre_en, cierra_en } };
  });
  p.control.abrir(id(1), ["administradores"], evaluacion); p.control.editar({ ...campos, titulo: "Corregida" });
  assert.equal(await p.control.guardar(), true); assert.equal(p.vistas.at(-1).evaluacion.titulo, "Corregida");
});
test("Rechaza horarios incoherentes, fechas imposibles y roles no autorizados", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; });
  assert.equal(p.control.abrir(id(1), ["estudiantes"]), false);
  p.control.abrir(id(1), ["docentes"]);
  for (const cierra_en of [campos.abre_en, "2030-01-01T09:00", "2030-02-30T11:00"]) {
    p.control.editar({ ...campos, cierra_en }); assert.equal(await p.control.guardar(), false);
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
  assert.equal(await p.control.guardar(), false); p.control.limpiar(); resolver({ evaluacion: { ...evaluacion, curso_id: id(1) } });
  assert.equal(await proceso, false); assert.equal(p.cambios(), 0);
});
test("La API diferencia POST y PUT y envia solo los campos permitidos", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.guardarEvaluacion(id(1), null, evaluacion.titulo, evaluacion.descripcion, evaluacion.abre_en, evaluacion.cierra_en);
  await api.guardarEvaluacion(id(1), id(2), evaluacion.titulo, evaluacion.descripcion, evaluacion.abre_en, evaluacion.cierra_en);
  assert.equal(llamadas[0].opciones.method, "POST"); assert.equal(llamadas[1].opciones.method, "PUT");
  assert.deepEqual(Object.keys(JSON.parse(llamadas[0].opciones.body)), ["titulo", "descripcion", "abre_en", "cierra_en"]);
  await assert.rejects(api.guardarEvaluacion(id(1), id(2), "Evaluacion", "", evaluacion.cierra_en, evaluacion.abre_en), { estado: 400 }); assert.equal(llamadas.length, 2);
});
test("No edita evaluaciones publicadas ni abiertas y exige una apertura futura al crear", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; });
  assert.equal(p.control.abrir(id(1), ["docentes"], { ...evaluacion, publicada: true }), false);
  assert.equal(p.control.abrir(id(1), ["docentes"], { ...evaluacion, abre_en: "2020-01-01T15:00:00Z" }), false);
  p.control.abrir(id(1), ["docentes"]); p.control.editar({ ...campos, abre_en: "2020-01-01T10:00" });
  assert.equal(await p.control.guardar(), false); assert.equal(llamadas, 0);
});
