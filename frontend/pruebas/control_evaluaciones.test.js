import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlEvaluaciones } from "../src/control_evaluaciones.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const evaluacion = (numero, hora = 12) => ({
  id: id(numero), titulo: `Evaluacion ${numero}`, descripcion: "Indicaciones de la evaluacion",
  abre_en: `2026-12-08T${hora}:00:00.000Z`, cierra_en: "2026-12-09T23:00:00.000Z", publicada: true
});

function preparar(listarEvaluaciones) {
  const vistas = [];
  const accesos = [];
  const control = crearControlEvaluaciones({ api: { listarEvaluaciones }, mostrar: vista => vistas.push(vista), alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, accesos };
}

test("Pagina las evaluaciones por el cursor del backend y conserva el orden de apertura", async () => {
  const consultas = [];
  const ctx = preparar(async (cursoId, cursor) => {
    consultas.push([cursoId, cursor]);
    return cursor === null ? { evaluaciones: [evaluacion(9)], siguiente: id(9) } : { evaluaciones: [evaluacion(1, 14)], siguiente: null };
  });
  assert.equal(await ctx.control.abrir(id(20)), true);
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(consultas, [[id(20), null], [id(20), id(9)]]);
  assert.deepEqual(ctx.vistas.at(-1).evaluaciones.map(t => t.id), [id(9), id(1)]);
  assert.equal(await ctx.control.cargar(), false);
});

test("Cambiar de pestana no duplica consultas ni borra la pagina actual", async () => {
  let resolver;
  let consultas = 0;
  const ctx = preparar(() => { consultas++; return new Promise(resolve => { resolver = resolve; }); });
  assert.equal(await ctx.control.abrir("invalido"), false);
  assert.equal(await ctx.control.cargar(), false);
  const pendiente = ctx.control.abrir(id(1));
  assert.equal(await ctx.control.cargar(), false);
  await ctx.control.abrir(id(1));
  resolver({ evaluaciones: [evaluacion(2)], siguiente: id(2) });
  await pendiente;
  await ctx.control.abrir(id(1));
  assert.equal(consultas, 1);
  assert.deepEqual(ctx.vistas.at(-1).evaluaciones, [evaluacion(2)]);
});

test("Muestra un listado vacio y conserva los borradores que autoriza el backend", async () => {
  const vacia = preparar(async () => ({ evaluaciones: [], siguiente: null }));
  await vacia.control.abrir(id(1));
  assert.equal(vacia.vistas.at(-1).estado, "vacia");
  assert.deepEqual(vacia.vistas.at(-1).evaluaciones, []);
  const borrador = { ...evaluacion(2), publicada: false };
  const ctx = preparar(async () => ({ evaluaciones: [borrador], siguiente: null }));
  await ctx.control.abrir(id(1));
  assert.equal(ctx.vistas.at(-1).evaluaciones[0].publicada, false);
});

test("Descarta respuestas anteriores al cambiar de curso o limpiar la sesion", async () => {
  let resolver;
  const ctx = preparar(cursoId => cursoId === id(1)
    ? new Promise(resolve => { resolver = resolve; })
    : Promise.resolve({ evaluaciones: [evaluacion(8)], siguiente: null }));
  const anterior = ctx.control.abrir(id(1));
  await ctx.control.abrir(id(2));
  resolver({ evaluaciones: [evaluacion(7)], siguiente: null });
  assert.equal(await anterior, false);
  assert.equal(ctx.vistas.at(-1).cursoId, id(2));
  assert.deepEqual(ctx.vistas.at(-1).evaluaciones, [evaluacion(8)]);
  const pendiente = ctx.control.abrir(id(1));
  ctx.control.limpiar();
  resolver({ evaluaciones: [evaluacion(7)], siguiente: null });
  assert.equal(await pendiente, false);
  assert.equal(ctx.vistas.at(-1).cursoId, null);
  assert.deepEqual(ctx.vistas.at(-1).evaluaciones, []);
});

test("Conserva el cursor y las evaluaciones para reintentar un fallo temporal", async () => {
  let intentos = 0;
  const cursores = [];
  const ctx = preparar(async (_curso, cursor) => {
    cursores.push(cursor);
    if (++intentos === 1) return { evaluaciones: [evaluacion(1)], siguiente: id(1) };
    if (intentos === 2) throw new Error("dato-privado");
    return { evaluaciones: [evaluacion(2, 14)], siguiente: null };
  });
  await ctx.control.abrir(id(1));
  assert.equal(await ctx.control.cargar(), false);
  assert.deepEqual(ctx.vistas.at(-1).evaluaciones, [evaluacion(1)]);
  assert.ok(!JSON.stringify(ctx.vistas).includes("dato-privado"));
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(cursores, [null, id(1), id(1)]);
});

test("Rechaza duplicados, fechas ambiguas, publicaciones invalidas y cursores incoherentes", async () => {
  for (const pagina of [
    {}, { evaluaciones: [evaluacion(1)], siguiente: null },
    { evaluaciones: [evaluacion(2), evaluacion(2)], siguiente: null },
    { evaluaciones: Array(51).fill(evaluacion(2)), siguiente: null },
    { evaluaciones: [evaluacion(2)], siguiente: id(3) },
    { evaluaciones: [], siguiente: id(2) },
    { evaluaciones: [{ ...evaluacion(2), abre_en: "2026-12-08T12:00:00" }], siguiente: null },
    { evaluaciones: [{ ...evaluacion(2), publicada: "true" }], siguiente: null },
    { evaluaciones: [{ ...evaluacion(2), descripcion: "a".repeat(10001) }], siguiente: null }
  ]) {
    let consultas = 0;
    const ctx = preparar(async () => ++consultas === 1 ? { evaluaciones: [evaluacion(1)], siguiente: id(1) } : pagina);
    await ctx.control.abrir(id(1));
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).evaluaciones, [evaluacion(1)]);
  }
});

test("Limpia las evaluaciones al perder permisos y diferencia un curso no disponible", async () => {
  for (const estado of [401, 403, 404]) {
    let consultas = 0;
    const ctx = preparar(async () => {
      if (++consultas === 1) return { evaluaciones: [evaluacion(1)], siguiente: id(1) };
      throw Object.assign(new Error("privado"), { estado });
    });
    await ctx.control.abrir(id(1));
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).evaluaciones, []);
    assert.deepEqual(ctx.accesos, estado === 404 ? [] : [estado]);
    if (estado === 404) {
      assert.equal(ctx.vistas.at(-1).estado, "no_disponible");
      assert.equal(await ctx.control.cargar(), false);
    }
  }
});
