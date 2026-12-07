import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlClases } from "../src/control_clases.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const curso = numero => ({ id: id(numero), nombre: `Curso ${numero}`, codigo: `CURSO-${numero}` });
const clase = (numero, hora = 12) => ({
  id: id(numero), titulo: `Clase ${numero}`, descripcion: "Contenido de la clase",
  inicio: `2026-12-07T${hora}:00:00.000Z`, fin: `2026-12-07T${hora + 1}:00:00.000Z`
});

function preparar(listarClases) {
  const vistas = [];
  const accesos = [];
  const control = crearControlClases({ api: { listarClases }, mostrar: vista => vistas.push(vista), alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, accesos };
}

test("Abre un curso y pagina las clases por el orden horario del backend, sin ordenar por UUID", async () => {
  const consultas = [];
  const ctx = preparar(async (cursoId, cursor) => {
    consultas.push([cursoId, cursor]);
    return cursor === null ? { clases: [clase(9, 12)], siguiente: id(9) } : { clases: [clase(1, 14)], siguiente: null };
  });
  assert.equal(await ctx.control.abrir(curso(20)), true);
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(consultas, [[id(20), null], [id(20), id(9)]]);
  assert.deepEqual(ctx.vistas.at(-1).clases.map(c => c.id), [id(9), id(1)]);
  assert.equal(ctx.vistas.at(-1).curso.nombre, "Curso 20");
  assert.equal(await ctx.control.cargar(), false);
});

test("Muestra un curso sin clases y evita repetir la consulta final", async () => {
  let consultas = 0;
  const ctx = preparar(async () => { consultas++; return { clases: [], siguiente: null }; });
  assert.equal(await ctx.control.cargar(), false);
  await ctx.control.abrir(curso(1));
  assert.equal(ctx.vistas.at(-1).estado, "vacia");
  assert.deepEqual(ctx.vistas.at(-1).clases, []);
  assert.equal(await ctx.control.cargar(), false);
  assert.equal(consultas, 1);
});

test("Una respuesta del curso anterior no reemplaza las clases del curso actual", async () => {
  let resolver;
  const ctx = preparar(cursoId => cursoId === id(1)
    ? new Promise(resolve => { resolver = resolve; })
    : Promise.resolve({ clases: [clase(8)], siguiente: null }));
  const anterior = ctx.control.abrir(curso(1));
  assert.equal(await ctx.control.abrir(curso(2)), true);
  resolver({ clases: [clase(7)], siguiente: null });
  assert.equal(await anterior, false);
  assert.equal(ctx.vistas.at(-1).curso.id, id(2));
  assert.deepEqual(ctx.vistas.at(-1).clases, [clase(8)]);
});

test("Volver a Mis cursos limpia la seleccion y descarta una consulta pendiente", async () => {
  let resolver;
  const ctx = preparar(() => new Promise(resolve => { resolver = resolve; }));
  const pendiente = ctx.control.abrir(curso(1));
  assert.equal(await ctx.control.cargar(), false);
  ctx.control.limpiar();
  resolver({ clases: [clase(1)], siguiente: null });
  assert.equal(await pendiente, false);
  assert.equal(ctx.vistas.at(-1).curso, null);
  assert.deepEqual(ctx.vistas.at(-1).clases, []);
});

test("Permite reintentar sin perder las clases ya consultadas ni el cursor", async () => {
  let intentos = 0;
  const consultas = [];
  const ctx = preparar(async (_curso, cursor) => {
    consultas.push(cursor);
    if (++intentos === 1) return { clases: [clase(1)], siguiente: id(1) };
    if (intentos === 2) throw new Error("dato-privado");
    return { clases: [clase(2, 14)], siguiente: null };
  });
  await ctx.control.abrir(curso(1));
  assert.equal(await ctx.control.cargar(), false);
  assert.deepEqual(ctx.vistas.at(-1).clases, [clase(1)]);
  assert.ok(!JSON.stringify(ctx.vistas).includes("dato-privado"));
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(consultas, [null, id(1), id(1)]);
});

test("Rechaza paginas duplicadas, horarios invalidos y cursores incoherentes sin alterar lo anterior", async () => {
  for (const pagina of [
    {}, { clases: [clase(1)], siguiente: null },
    { clases: [clase(2), clase(2)], siguiente: null },
    { clases: Array(51).fill(clase(2)), siguiente: null },
    { clases: [clase(2)], siguiente: id(3) },
    { clases: [], siguiente: id(2) },
    { clases: [{ ...clase(2), titulo: "" }], siguiente: null },
    { clases: [{ ...clase(2), inicio: "invalido" }], siguiente: null },
    { clases: [{ ...clase(2), inicio: "2026-12-07T12:00:00" }], siguiente: null },
    { clases: [{ ...clase(2), fin: clase(2).inicio }], siguiente: null }
  ]) {
    let consultas = 0;
    const ctx = preparar(async () => ++consultas === 1 ? { clases: [clase(1)], siguiente: id(1) } : pagina);
    await ctx.control.abrir(curso(1));
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).clases, [clase(1)]);
    assert.equal(ctx.vistas.at(-1).siguiente, id(1));
  }
});

test("Una denegacion limpia las clases y un curso ausente permite volver sin cerrar la sesion", async () => {
  for (const estado of [401, 403, 404]) {
    let consultas = 0;
    const ctx = preparar(async () => {
      if (++consultas === 1) return { clases: [clase(1)], siguiente: id(1) };
      throw Object.assign(new Error("privado"), { estado });
    });
    await ctx.control.abrir(curso(1));
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).clases, []);
    assert.deepEqual(ctx.accesos, estado === 404 ? [] : [estado]);
    if (estado === 404) {
      assert.equal(ctx.vistas.at(-1).estado, "no_disponible");
      assert.equal(await ctx.control.cargar(), false);
    }
  }
});

test("No consulta cursos invalidos ni publica metadatos adicionales de las clases", async () => {
  let consultas = 0;
  const ctx = preparar(async () => { consultas++; return { clases: [{ ...clase(1), secreto: "no-mostrar" }], siguiente: null }; });
  for (const invalido of [null, {}, { ...curso(1), id: "otro" }, { ...curso(1), nombre: "" }]) {
    assert.equal(await ctx.control.abrir(invalido), false);
  }
  assert.equal(consultas, 0);
  await ctx.control.abrir(curso(1));
  assert.ok(!JSON.stringify(ctx.vistas).includes("no-mostrar"));
});
