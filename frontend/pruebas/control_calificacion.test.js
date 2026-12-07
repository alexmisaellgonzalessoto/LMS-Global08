import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlCalificacion } from "../src/control_calificacion.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const nota = (porcentaje = 87.5, entregaId = id(3)) => ({ calificacion: {
  entrega_id: entregaId, porcentaje, retroalimentacion: "Buen desarrollo de la respuesta.", calificada_en: "2026-12-09T12:00:00.000Z"
} });
const fallo = estado => Object.assign(new Error("dato-privado"), { estado });

function preparar(consultarCalificacion) {
  const vistas = [];
  const accesos = [];
  const control = crearControlCalificacion({ api: { consultarCalificacion }, mostrar: vista => vistas.push(vista), alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, accesos };
}

test("Muestra el porcentaje real, incluidos cero y decimales, sin convertir la escala", async () => {
  for (const porcentaje of [0, 87.5, 100]) {
    const ctx = preparar(async () => nota(porcentaje));
    assert.equal(await ctx.control.abrir(id(1), id(2), id(3)), true);
    assert.deepEqual(ctx.vistas.at(-1).calificacion, {
      porcentaje, retroalimentacion: "Buen desarrollo de la respuesta.", calificada_en: "2026-12-09T12:00:00.000Z"
    });
  }
});

test("Una calificacion ausente queda pendiente y se puede consultar despues", async () => {
  let consultas = 0;
  const ctx = preparar(async () => { if (++consultas === 1) throw fallo(404); return nota(); });
  assert.equal(await ctx.control.abrir(id(1), id(2), id(3)), true);
  assert.equal(ctx.vistas.at(-1).estado, "pendiente");
  assert.equal(ctx.vistas.at(-1).calificacion, null);
  assert.equal(await ctx.control.consultar(), true);
  assert.equal(ctx.vistas.at(-1).calificacion.porcentaje, 87.5);
});

test("Rechaza notas de otra entrega y datos fuera del contrato sin mostrar comentarios ajenos", async () => {
  for (const cambios of [
    { entrega_id: id(8) }, { porcentaje: -1 }, { porcentaje: 101 },
    { porcentaje: "90" }, { porcentaje: 90.001 }, { porcentaje: null },
    { retroalimentacion: "a".repeat(4001) }, { calificada_en: "fecha-invalida" }
  ]) {
    const datos = nota();
    Object.assign(datos.calificacion, { retroalimentacion: "comentario-privado" }, cambios);
    const ctx = preparar(async () => datos);
    assert.equal(await ctx.control.abrir(id(1), id(2), id(3)), false);
    assert.equal(ctx.vistas.at(-1).calificacion, null);
    assert.ok(!JSON.stringify(ctx.vistas).includes("comentario-privado"));
  }
});

test("Un fallo de consulta elimina la nota anterior y contiene los detalles internos", async () => {
  for (const estado of [401, 403, 503]) {
    let consultas = 0;
    const ctx = preparar(async () => { if (++consultas === 1) return nota(); throw fallo(estado); });
    await ctx.control.abrir(id(1), id(2), id(3));
    assert.equal(await ctx.control.consultar(), false);
    assert.equal(ctx.vistas.at(-1).calificacion, null);
    assert.ok(!JSON.stringify(ctx.vistas).includes("dato-privado"));
    assert.deepEqual(ctx.accesos, estado === 503 ? [] : [estado]);
  }
});

test("Cambiar de entrega descarta respuestas anteriores sin mezclar calificaciones", async () => {
  let resolver;
  const ctx = preparar((_curso, tareaId) => tareaId === id(2)
    ? new Promise(resolve => { resolver = resolve; })
    : Promise.resolve(nota(95, id(8))));
  const anterior = ctx.control.abrir(id(1), id(2), id(3));
  await ctx.control.abrir(id(1), id(9), id(8));
  resolver(nota(20));
  assert.equal(await anterior, false);
  assert.equal(ctx.vistas.at(-1).calificacion.porcentaje, 95);
});

test("Evita consultas duplicadas y limpiar la sesion impide mostrar respuestas tardias", async () => {
  let consultas = 0;
  let resolver;
  const ctx = preparar(() => { consultas++; return new Promise(resolve => { resolver = resolve; }); });
  assert.equal(await ctx.control.consultar(), false);
  const pendiente = ctx.control.abrir(id(1), id(2), id(3));
  assert.equal(await ctx.control.consultar(), false);
  await ctx.control.abrir(id(1), id(2), id(3));
  assert.equal(consultas, 1);
  ctx.control.limpiar();
  resolver(nota());
  assert.equal(await pendiente, false);
  assert.equal(ctx.vistas.at(-1).activa, false);
  assert.equal(ctx.vistas.at(-1).calificacion, null);
});

test("Un identificador invalido limpia la seleccion anterior sin consultar otra entrega", async () => {
  let consultas = 0;
  const ctx = preparar(async () => { consultas++; return nota(); });
  await ctx.control.abrir(id(1), id(2), id(3));
  assert.equal(await ctx.control.abrir(id(1), id(2), "invalido"), false);
  assert.equal(ctx.vistas.at(-1).activa, false);
  assert.equal(ctx.vistas.at(-1).calificacion, null);
  assert.equal(consultas, 1);
});
