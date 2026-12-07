import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlCursos } from "../src/control_cursos.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const curso = numero => ({ id: id(numero), codigo: `CURSO-${numero}`, nombre: `Curso ${numero}`, descripcion: "Material del curso" });

function preparar(listarCursos) {
  const vistas = [];
  const accesos = [];
  const control = crearControlCursos({ api: { listarCursos }, mostrar: vista => vistas.push(vista), alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, accesos };
}

test("Acumula paginas de cursos y envia el cursor recibido por el backend", async () => {
  const cursores = [];
  const ctx = preparar(async cursor => {
    cursores.push(cursor);
    return cursor === null ? { cursos: [curso(1), curso(2)], siguiente: id(2) } : { cursos: [curso(3)], siguiente: null };
  });
  assert.equal(await ctx.control.cargar(), true);
  assert.equal(ctx.vistas.at(-1).siguiente, id(2));
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(cursores, [null, id(2)]);
  assert.deepEqual(ctx.vistas.at(-1).cursos.map(c => c.id), [id(1), id(2), id(3)]);
  assert.equal(ctx.vistas.at(-1).siguiente, null);
  assert.equal(await ctx.control.cargar(), false);
  assert.equal(cursores.length, 2);
});

test("Muestra una lista vacia y no inventa cursos ni repite la consulta", async () => {
  let consultas = 0;
  const ctx = preparar(async () => { consultas++; return { cursos: [], siguiente: null }; });
  await ctx.control.cargar();
  assert.equal(ctx.vistas.at(-1).estado, "vacia");
  assert.deepEqual(ctx.vistas.at(-1).cursos, []);
  assert.equal(await ctx.control.cargar(), false);
  assert.equal(consultas, 1);
});

test("Evita consultas simultaneas al pulsar varias veces", async () => {
  let resolver;
  let consultas = 0;
  const ctx = preparar(() => { consultas++; return new Promise(resolve => { resolver = resolve; }); });
  const pendiente = ctx.control.cargar();
  assert.equal(await ctx.control.cargar(), false);
  resolver({ cursos: [curso(1)], siguiente: null });
  assert.equal(await pendiente, true);
  assert.equal(consultas, 1);
});

test("Conserva la pagina previa y el cursor para reintentar un fallo temporal", async () => {
  let intentos = 0;
  const cursores = [];
  const ctx = preparar(async cursor => {
    cursores.push(cursor);
    intentos++;
    if (intentos === 1) return { cursos: [curso(1)], siguiente: id(1) };
    if (intentos === 2) throw new Error("detalle-privado");
    return { cursos: [curso(2)], siguiente: null };
  });
  await ctx.control.cargar();
  assert.equal(await ctx.control.cargar(), false);
  assert.equal(ctx.vistas.at(-1).estado, "error");
  assert.deepEqual(ctx.vistas.at(-1).cursos, [curso(1)]);
  assert.equal(ctx.vistas.at(-1).siguiente, id(1));
  assert.ok(!JSON.stringify(ctx.vistas).includes("detalle-privado"));
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(cursores, [null, id(1), id(1)]);
});

test("Rechaza paginas invalidas y cursores que repiten o retroceden", async () => {
  for (const pagina of [
    {}, { cursos: [], siguiente: "invalido" }, { cursos: Array(51).fill(curso(2)), siguiente: null },
    { cursos: [{ ...curso(2), id: "invalido" }], siguiente: null },
    { cursos: [curso(1)], siguiente: null },
    { cursos: [curso(3), curso(2)], siguiente: null },
    { cursos: [curso(2), curso(2)], siguiente: null },
    { cursos: [curso(2)], siguiente: id(3) },
    { cursos: [], siguiente: id(2) },
    { cursos: [{ ...curso(2), nombre: "" }], siguiente: null }
  ]) {
    let consultas = 0;
    const ctx = preparar(async () => ++consultas === 1 ? { cursos: [curso(1)], siguiente: id(1) } : pagina);
    await ctx.control.cargar();
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).cursos, [curso(1)]);
    assert.equal(ctx.vistas.at(-1).siguiente, id(1));
  }
});

test("Un fallo de autorizacion limpia los cursos y avisa al control de acceso", async () => {
  for (const estado of [401, 403]) {
    let consultas = 0;
    const ctx = preparar(async () => {
      if (++consultas === 1) return { cursos: [curso(1)], siguiente: id(1) };
      throw Object.assign(new Error("informacion-privada"), { estado });
    });
    await ctx.control.cargar();
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).cursos, []);
    assert.equal(ctx.vistas.at(-1).siguiente, null);
    assert.deepEqual(ctx.accesos, [estado]);
    assert.ok(!JSON.stringify(ctx.vistas).includes("informacion-privada"));
  }
});

test("Ignora una respuesta antigua despues de limpiar la sesion", async () => {
  let resolver;
  let consultas = 0;
  const ctx = preparar(() => ++consultas === 1
    ? new Promise(resolve => { resolver = resolve; })
    : Promise.resolve({ cursos: [curso(2)], siguiente: null }));
  const anterior = ctx.control.cargar();
  ctx.control.limpiar();
  assert.deepEqual(ctx.vistas.at(-1).cursos, []);
  await ctx.control.cargar();
  resolver({ cursos: [curso(1)], siguiente: null });
  assert.equal(await anterior, false);
  assert.deepEqual(ctx.vistas.at(-1).cursos, [curso(2)]);
});

test("Publica solo los campos de la tarjeta y evita compartir el estado interno", async () => {
  const ctx = preparar(async () => ({ cursos: [{ ...curso(1), secreto: "no-publicar" }], siguiente: id(1) }));
  await ctx.control.cargar();
  assert.ok(!JSON.stringify(ctx.vistas).includes("no-publicar"));
  ctx.vistas.at(-1).cursos[0].nombre = "modificado";
  await ctx.control.cargar();
  assert.equal(ctx.vistas.at(-1).cursos[0].nombre, curso(1).nombre);
});
