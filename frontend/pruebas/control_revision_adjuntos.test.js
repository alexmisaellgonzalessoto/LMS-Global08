import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlRevisionAdjuntos } from "../src/control_revision_adjuntos.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const archivo = n => ({ id: id(n), nombre_original: "respuesta.pdf", tipo_contenido: "application/pdf", tamano_bytes: "100", estado: "disponible" });
const descarga = entrega => ({ descarga: { metodo: "GET", vence_en_segundos: 300,
  url: `https://lms-materiales.s3.us-east-2.amazonaws.com/instituciones/${id(4)}/entregas/${entrega}/archivos/${id(5)}?X-Amz-Signature=${"a".repeat(64)}&X-Amz-Expires=300` } });
function preparar(cambios = {}) {
  const vistas = [], destinos = [], permisos = [], consultas = [];
  const api = { listarAdjuntosRevision: async (...args) => { consultas.push(args); return { archivos: [archivo(5)], siguiente: null }; },
    descargarAdjuntoRevision: async () => descarga(id(3)), ...cambios };
  const control = crearControlRevisionAdjuntos({ api, mostrar: v => vistas.push(v), descargar: url => destinos.push(url), alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, destinos, permisos, consultas };
}
test("Consulta la entrega elegida y descarga solo archivos confirmados del mismo destino", async () => {
  const p = preparar(); await p.control.abrir(id(1), id(2), id(3), id(4));
  assert.deepEqual(p.consultas[0], [id(1), id(2), id(3), null]);
  assert.equal(await p.control.descargar(id(5)), true);
  assert.deepEqual(p.destinos, [descarga(id(3)).descarga.url]);
  assert.equal(JSON.stringify(p.vistas).includes("X-Amz-Signature"), false);
  assert.equal(await p.control.descargar(id(9)), false);
});
test("Rechaza un enlace de otra entrega y archivos pendientes", async () => {
  const p = preparar({ descargarAdjuntoRevision: async () => descarga(id(9)) });
  await p.control.abrir(id(1), id(2), id(3), id(4));
  assert.equal(await p.control.descargar(id(5)), false); assert.deepEqual(p.destinos, []);
  const q = preparar({ listarAdjuntosRevision: async () => ({ archivos: [{ ...archivo(5), estado: "pendiente" }], siguiente: null }) });
  assert.equal(await q.control.abrir(id(1), id(2), id(3), id(4)), false);
  assert.deepEqual(q.vistas.at(-1).archivos, []);
});
test("Pagina por el cursor del servidor y cambia de entrega aunque permanezca en el mismo curso", async () => {
  const consultas = [];
  const p = preparar({ listarAdjuntosRevision: async (_c, _t, entrega, cursor) => {
    consultas.push([entrega, cursor]); return cursor ? { archivos: [archivo(5)], siguiente: null } : { archivos: [archivo(9)], siguiente: id(9) };
  } });
  await p.control.abrir(id(1), id(2), id(3), id(4)); await p.control.cargar();
  assert.deepEqual(p.vistas.at(-1).archivos.map(a => a.id), [id(9), id(5)]);
  await p.control.abrir(id(1), id(2), id(8), id(4));
  assert.deepEqual(consultas.at(-1), [id(8), null]);
});
test("Cerrar la revision descarta descargas tardias y perder permisos borra los archivos", async () => {
  let resolver;
  const p = preparar({ descargarAdjuntoRevision: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(id(1), id(2), id(3), id(4)); const proceso = p.control.descargar(id(5));
  p.control.limpiar(); resolver(descarga(id(3))); assert.equal(await proceso, false); assert.deepEqual(p.destinos, []);
  const q = preparar({ descargarAdjuntoRevision: async () => { throw { estado: 403 }; } });
  await q.control.abrir(id(1), id(2), id(3), id(4)); await q.control.descargar(id(5));
  assert.deepEqual(q.permisos, [403]); assert.deepEqual(q.vistas.at(-1).archivos, []);
});
test("La API usa rutas de revision con GET y valida todos los identificadores antes del envio", async () => {
  const consultas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    consultas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.listarAdjuntosRevision(id(1), id(2), id(3), id(5)); await api.descargarAdjuntoRevision(id(1), id(2), id(3), id(5));
  assert.ok(consultas[0].url.endsWith(`/entregas/${id(3)}?despues=${id(5)}`));
  assert.ok(consultas[1].url.endsWith(`/entregas/${id(3)}/archivos/${id(5)}/descarga`));
  for (const c of consultas) { assert.equal(c.opciones.method, "GET"); assert.equal(c.opciones.body, undefined); }
  await assert.rejects(api.descargarAdjuntoRevision(id(1), id(2), "otro", id(5)), { estado: 400 });
  assert.equal(consultas.length, 2);
});
