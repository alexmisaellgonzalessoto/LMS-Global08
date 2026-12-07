import { test } from "node:test";
import assert from "node:assert/strict";
import { crearGestionTareas } from "../src/gestion_tareas.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tarea = { id: id(2), titulo: "Tarea", descripcion: "Indicaciones", fecha_limite: "2030-01-01T15:00:45.123Z", publicada: false };
function preparar(editarTarea) {
  const vistas = []; let veces = 0;
  const control = crearGestionTareas({ api: { editarTarea }, mostrar: v => vistas.push(v), alCambiar: () => { veces++; }, reloj: () => Date.parse("2026-01-01") });
  return { control, vistas, veces: () => veces };
}
test("Carga el borrador en horario de Peru y preserva segundos al editar solo el texto", async () => {
  const p = preparar(async (curso, tareaId, titulo, descripcion, limite) => {
    assert.equal(limite, tarea.fecha_limite);
    return { tarea: { ...tarea, curso_id: curso, id: tareaId, titulo, descripcion, fecha_limite: limite } };
  });
  p.control.abrir(id(1), ["docentes"], tarea);
  assert.equal(p.vistas.at(-1).borrador.fecha, "2030-01-01T10:00");
  p.control.editar({ titulo: "Tarea corregida", descripcion: "Indicaciones", fecha: "2030-01-01T10:00" });
  assert.equal(p.vistas.at(-1).puedePublicar, false);
  assert.equal(await p.control.publicar(true), false);
  assert.equal(await p.control.guardarCambios(), true);
  assert.equal(p.vistas.at(-1).tarea.titulo, "Tarea corregida");
  assert.equal(p.vistas.at(-1).puedePublicar, true); assert.equal(p.veces(), 1);
});
test("Convierte una fecha modificada y no guarda fechas vencidas ni borradores sin cambios", async () => {
  let llamadas = 0;
  const p = preparar(async (_c, _t, titulo, descripcion, limite) => {
    llamadas++; assert.equal(limite, "2030-01-02T16:00:00.000Z");
    return { tarea: { ...tarea, curso_id: id(1), titulo, descripcion, fecha_limite: limite } };
  });
  p.control.abrir(id(1), ["docentes"], tarea); assert.equal(await p.control.guardarCambios(), false);
  p.control.editar({ titulo: "Tarea", descripcion: "Indicaciones", fecha: "2020-01-01T10:00" });
  assert.equal(await p.control.guardarCambios(), false);
  p.control.editar({ titulo: "Tarea", descripcion: "Indicaciones", fecha: "2030-01-02T11:00" });
  assert.equal(await p.control.guardarCambios(), true); assert.equal(llamadas, 1);
});
test("Una respuesta perdida conserva los cambios y exige recuperar el borrador antes de reenviar", async () => {
  let llamadas = 0;
  const p = preparar(async () => { llamadas++; throw new Error(); });
  p.control.abrir(id(1), ["docentes"], tarea);
  p.control.editar({ titulo: "Corregida", descripcion: "Indicaciones", fecha: "2030-01-01T10:00" });
  assert.equal(await p.control.guardarCambios(), false); assert.equal(await p.control.guardarCambios(), false);
  assert.equal(p.vistas.at(-1).borrador.titulo, "Corregida"); assert.equal(llamadas, 1);
  assert.equal(p.control.abrir(id(1), ["docentes"], { ...tarea, publicada: true }), false);
});
test("Descarta una edicion tardia despues de cerrar la sesion", async () => {
  let resolver;
  const p = preparar(() => new Promise(r => { resolver = r; }));
  p.control.abrir(id(1), ["docentes"], tarea); p.control.editar({ titulo: "Corregida", descripcion: "Indicaciones", fecha: "2030-01-01T10:00" });
  const proceso = p.control.guardarCambios(); p.control.limpiar(); resolver({ tarea: { ...tarea, curso_id: id(1), titulo: "Corregida" } });
  assert.equal(await proceso, false); assert.equal(p.vistas.at(-1).activa, false); assert.equal(p.veces(), 0);
});
test("La API edita mediante PUT solo con los campos permitidos y valida el identificador", async () => {
  let opciones, url;
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (u, o) => {
    url = u; opciones = o; return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.editarTarea(id(1), id(2), "Titulo", "Texto", tarea.fecha_limite);
  assert.ok(url.endsWith(`/api/tareas/cursos/${id(1)}/${id(2)}`)); assert.equal(opciones.method, "PUT");
  assert.deepEqual(JSON.parse(opciones.body), { titulo: "Titulo", descripcion: "Texto", fecha_limite: tarea.fecha_limite });
  await assert.rejects(api.editarTarea(id(1), "otro", "Titulo", "Texto", tarea.fecha_limite), { estado: 400 });
});
