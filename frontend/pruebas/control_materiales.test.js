import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlMateriales } from "../src/control_materiales.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const archivo = numero => ({ id: id(numero), nombre_original: `Material ${numero}.pdf`, tipo_contenido: "application/pdf", tamano_bytes: "2048", estado: "disponible" });
const fallo = estado => Object.assign(new Error("detalle-privado"), { estado });
function descarga(cursoId = id(1), archivoId = id(3), institucionId = id(2)) {
  return { descarga: {
    url: `https://materiales-prueba.s3.us-east-2.amazonaws.com/instituciones/${institucionId}/cursos/${cursoId}/archivos/${archivoId}?X-Amz-Signature=${"a".repeat(64)}&X-Amz-Expires=300`,
    metodo: "GET", vence_en_segundos: 300
  } };
}

function preparar(cambios = {}) {
  const vistas = [];
  const destinos = [];
  const accesos = [];
  const consultas = [];
  const api = {
    listarMateriales: async () => ({ archivos: [archivo(3)], siguiente: null }),
    descargarMaterial: async (cursoId, archivoId) => { consultas.push([cursoId, archivoId]); return descarga(cursoId, archivoId); },
    ...cambios
  };
  const control = crearControlMateriales({ api, mostrar: vista => vistas.push(vista), descargar: url => destinos.push(url), alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, destinos, accesos, consultas };
}

test("Pagina por el cursor del backend y publica solo los metadatos del material", async () => {
  const cursores = [];
  const ctx = preparar({ listarMateriales: async (_curso, cursor) => {
    cursores.push(cursor);
    return cursor === null ? { archivos: [{ ...archivo(9), clave_objeto: "no-publicar" }], siguiente: id(9) } : { archivos: [archivo(3)], siguiente: null };
  } });
  await ctx.control.abrir(id(1), id(2));
  await ctx.control.cargar();
  assert.deepEqual(cursores, [null, id(9)]);
  assert.deepEqual(ctx.vistas.at(-1).archivos.map(a => a.id), [id(9), id(3)]);
  assert.ok(!JSON.stringify(ctx.vistas).includes("no-publicar"));
  assert.equal(await ctx.control.cargar(), false);
});

test("Prepara una descarga GET de S3 del archivo, curso e institucion seleccionados", async () => {
  const ctx = preparar();
  await ctx.control.abrir(id(1), id(2));
  assert.equal(await ctx.control.descargar(id(3)), true);
  assert.deepEqual(ctx.consultas, [[id(1), id(3)]]);
  assert.equal(ctx.destinos[0], descarga().descarga.url);
  assert.ok(!JSON.stringify(ctx.vistas).includes("X-Amz-Signature"));
  assert.equal(ctx.vistas.at(-1).descargando, null);
});

test("No descarga materiales pendientes ni identificadores ajenos al listado", async () => {
  const ctx = preparar({ listarMateriales: async () => ({ archivos: [{ ...archivo(3), estado: "pendiente" }], siguiente: null }) });
  await ctx.control.abrir(id(1), id(2));
  assert.equal(await ctx.control.descargar(id(3)), false);
  assert.equal(await ctx.control.descargar(id(4)), false);
  assert.equal(ctx.consultas.length, 0);
});

test("Rechaza enlaces de otro destino, institucion, curso, archivo, region o metodo", async () => {
  const cambios = [
    d => { d.descarga.url = d.descarga.url.replace("https:", "http:"); },
    d => { d.descarga.url = d.descarga.url.replace("materiales-prueba.s3.us-east-2.amazonaws.com", "otro.ejemplo.com"); },
    d => { d.descarga.url = d.descarga.url.replace("us-east-2", "us-east-1"); },
    d => { d.descarga.url = descarga(id(1), id(3), id(8)).descarga.url; },
    d => { d.descarga.url = descarga(id(8)).descarga.url; },
    d => { d.descarga.url = descarga(id(1), id(8)).descarga.url; },
    d => { d.descarga.url += "#fragmento"; },
    d => { d.descarga.url = d.descarga.url.replace("X-Amz-Signature=", "otra-firma="); },
    d => { d.descarga.vence_en_segundos = 301; },
    d => { d.descarga.vence_en_segundos = 100; },
    d => { d.descarga.metodo = "PUT"; }
  ];
  for (const cambiar of cambios) {
    const datos = descarga();
    cambiar(datos);
    const ctx = preparar({ descargarMaterial: async () => datos });
    await ctx.control.abrir(id(1), id(2));
    assert.equal(await ctx.control.descargar(id(3)), false);
    assert.equal(ctx.destinos.length, 0);
    assert.ok(!JSON.stringify(ctx.vistas).includes("X-Amz-Signature"));
  }
});

test("Cambiar de curso o cerrar la sesion descarta una descarga pendiente", async () => {
  for (const cerrar of [false, true]) {
    let resolver;
    const ctx = preparar({ descargarMaterial: () => new Promise(resolve => { resolver = resolve; }) });
    await ctx.control.abrir(id(1), id(2));
    const pendiente = ctx.control.descargar(id(3));
    if (cerrar) ctx.control.limpiar();
    else await ctx.control.abrir(id(7), id(2));
    resolver(descarga());
    assert.equal(await pendiente, false);
    assert.equal(ctx.destinos.length, 0);
  }
});

test("Un fallo de pagina conserva el cursor y permite reintentar sin duplicar archivos", async () => {
  let llamadas = 0;
  const ctx = preparar({ listarMateriales: async () => {
    llamadas++;
    if (llamadas === 1) return { archivos: [archivo(3)], siguiente: id(3) };
    if (llamadas === 2) throw fallo(503);
    return { archivos: [archivo(4)], siguiente: null };
  } });
  await ctx.control.abrir(id(1), id(2));
  assert.equal(await ctx.control.cargar(), false);
  assert.deepEqual(ctx.vistas.at(-1).archivos, [archivo(3)]);
  assert.equal(ctx.vistas.at(-1).siguiente, id(3));
  assert.equal(await ctx.control.cargar(), true);
  assert.deepEqual(ctx.vistas.at(-1).archivos, [archivo(3), archivo(4)]);
});

test("Perder permisos limpia los materiales y avisa al control de acceso", async () => {
  for (const estado of [401, 403]) {
    const ctx = preparar({ descargarMaterial: async () => { throw fallo(estado); } });
    await ctx.control.abrir(id(1), id(2));
    assert.equal(await ctx.control.descargar(id(3)), false);
    assert.deepEqual(ctx.vistas.at(-1).archivos, []);
    assert.deepEqual(ctx.accesos, [estado]);
    assert.ok(!JSON.stringify(ctx.vistas).includes("detalle-privado"));
  }
});

test("Evita duplicar la carga al cambiar de pestana y distingue un listado vacio", async () => {
  let llamadas = 0;
  const ctx = preparar({ listarMateriales: async () => { llamadas++; return { archivos: [], siguiente: null }; } });
  assert.equal(await ctx.control.cargar(), false);
  assert.equal(await ctx.control.abrir("invalido", id(2)), false);
  await ctx.control.abrir(id(1), id(2));
  await ctx.control.abrir(id(1), id(2));
  assert.equal(ctx.vistas.at(-1).estado, "vacia");
  assert.equal(llamadas, 1);
});

test("Rechaza paginas duplicadas, metadatos invalidos y cursores incoherentes", async () => {
  for (const pagina of [
    { archivos: [archivo(3)], siguiente: null },
    { archivos: [archivo(4), archivo(4)], siguiente: null },
    { archivos: [archivo(4)], siguiente: id(5) },
    { archivos: [{ ...archivo(4), nombre_original: "../archivo.pdf" }], siguiente: null },
    { archivos: [{ ...archivo(4), tamano_bytes: "0" }], siguiente: null },
    { archivos: [{ ...archivo(4), estado: "otro" }], siguiente: null }
  ]) {
    let llamadas = 0;
    const ctx = preparar({ listarMateriales: async () => ++llamadas === 1 ? { archivos: [archivo(3)], siguiente: id(3) } : pagina });
    await ctx.control.abrir(id(1), id(2));
    assert.equal(await ctx.control.cargar(), false);
    assert.deepEqual(ctx.vistas.at(-1).archivos, [archivo(3)]);
  }
});
