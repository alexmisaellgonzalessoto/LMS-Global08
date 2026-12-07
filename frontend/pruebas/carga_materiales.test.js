import { test } from "node:test";
import assert from "node:assert/strict";
import { crearCargaMateriales } from "../src/carga_materiales.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const archivo = () => new File(["hola"], "guia.txt", { type: "text/plain" });
const registro = estado => ({ id: id(3), curso_id: id(1), nombre_original: "guia.txt", tipo_contenido: "text/plain", tamano_bytes: "4", estado });
const carga = () => ({ metodo: "PUT", vence_en_segundos: 300,
  url: `https://lms-materiales.s3.us-east-2.amazonaws.com/instituciones/${id(2)}/cursos/${id(1)}/archivos/${id(3)}?X-Amz-Expires=300&X-Amz-Signature=${"a".repeat(64)}`,
  encabezados: { "Content-Type": "text/plain", "Content-Length": "4", "If-None-Match": "*" } });
function preparar({ llamada = async () => null, solicitar = async () => ({ ok: true }) } = {}) {
  const vistas = [], consultas = [], permisos = []; let actualizaciones = 0;
  const control = crearCargaMateriales({ api: { cargarMaterial: async (curso, opciones) => {
    consultas.push({ curso, ...opciones }); const especial = await llamada(opciones); if (especial) return especial;
    if (opciones.accion === "registrar") return { archivo: registro("pendiente") };
    if (opciones.accion === "carga") return { carga: carga() };
    return { archivo: registro("disponible") };
  } }, solicitar, mostrar: v => vistas.push(v), alActualizar: () => { actualizaciones++; }, alPerderAcceso: e => permisos.push(e) });
  return { control, vistas, consultas, permisos, actualizaciones: () => actualizaciones };
}
test("Registra, sube y confirma un material sin enviar Bearer ni Content-Length manual al almacenamiento", async () => {
  let opciones;
  const p = preparar({ solicitar: async (url, o) => { assert.equal(url, carga().url); opciones = o; return { ok: true }; } });
  assert.equal(p.control.abrir(id(1), id(2), ["docentes"]), true); const fichero = archivo();
  assert.equal(await p.control.subir(fichero), true);
  assert.deepEqual(p.consultas.map(c => c.accion), ["registrar", "carga", "confirmacion"]);
  assert.equal(opciones.body, fichero); assert.deepEqual(opciones.headers, { "Content-Type": "text/plain", "If-None-Match": "*" });
  assert.equal(opciones.credentials, "omit"); assert.equal(p.actualizaciones(), 1); assert.equal(p.vistas.at(-1).pendiente, null);
});
test("Una respuesta perdida de la subida permite comprobar la carga sin volver a registrar el material", async () => {
  const p = preparar({ solicitar: async () => { throw new Error(); } }); p.control.abrir(id(1), id(2), ["docentes"]);
  assert.equal(await p.control.subir(archivo()), false); assert.equal(p.vistas.at(-1).pendiente.id, id(3));
  assert.equal(await p.control.comprobar(), true); assert.equal(p.consultas.filter(c => c.accion === "registrar").length, 1);
});
test("Recupera un pendiente del listado y reintenta el mismo registro si el archivo no existe", async () => {
  let primera = true;
  const p = preparar({ llamada: async o => { if (o.accion === "confirmacion" && primera) { primera = false; throw { estado: 409 }; } } });
  p.control.abrir(id(1), id(2), ["administradores"]); assert.equal(await p.control.comprobar(registro("pendiente")), false);
  assert.equal(await p.control.subir(new File(["otro"], "otro.txt", { type: "text/plain" })), false);
  assert.equal(await p.control.subir(archivo()), true); assert.equal(p.consultas.some(c => c.accion === "registrar"), false);
});
test("No crea otro registro si se pierde el recibo y rechaza enlaces de otra entrega o curso", async () => {
  const p = preparar({ llamada: async o => { if (o.accion === "registrar") throw new Error(); } });
  p.control.abrir(id(1), id(2), ["docentes"]); assert.equal(await p.control.subir(archivo()), false); assert.equal(await p.control.subir(archivo()), false);
  assert.equal(p.consultas.length, 1); assert.equal(p.vistas.at(-1).registroIncierto, true);
  let subidas = 0;
  const q = preparar({ llamada: async o => o.accion === "carga" ? { carga: { ...carga(), url: carga().url.replace(`/cursos/${id(1)}/`, `/entregas/${id(1)}/`) } } : null,
    solicitar: async () => { subidas++; return { ok: true }; } });
  q.control.abrir(id(1), id(2), ["docentes"]); assert.equal(await q.control.subir(archivo()), false); assert.equal(subidas, 0);
});
test("Bloquea estudiantes, limpia permisos perdidos y cancela la transferencia al salir del curso", async () => {
  const p = preparar(); assert.equal(p.control.abrir(id(1), id(2), ["estudiantes"]), false); assert.equal(await p.control.subir(archivo()), false);
  let resolver, opciones;
  const q = preparar({ solicitar: (_url, o) => { opciones = o; return new Promise(r => { resolver = r; }); } });
  q.control.abrir(id(1), id(2), ["docentes"]); const proceso = q.control.subir(archivo());
  while (!resolver) await new Promise(r => setImmediate(r));
  assert.equal(await q.control.subir(archivo()), false); q.control.limpiar(); assert.equal(opciones.signal.aborted, true);
  resolver({ ok: true }); assert.equal(await proceso, false); assert.equal(q.actualizaciones(), 0);
  const r = preparar({ llamada: async () => { throw { estado: 403 }; } }); r.control.abrir(id(1), id(2), ["docentes"]);
  await r.control.subir(archivo()); assert.deepEqual(r.permisos, [403]); assert.equal(r.vistas.at(-1).activa, false);
});
test("La API registra solo metadatos y usa POST y PUT con cuerpos vacios para preparar y confirmar", async () => {
  const consultas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    consultas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.cargarMaterial(id(1), { accion: "registrar", metadatos: { nombre_original: "guia.txt", tipo_contenido: "text/plain", tamano_bytes: 4, autor_id: id(9) } });
  await api.cargarMaterial(id(1), { accion: "carga", archivoId: id(3) }); await api.cargarMaterial(id(1), { accion: "confirmacion", archivoId: id(3) });
  assert.equal(Object.hasOwn(JSON.parse(consultas[0].opciones.body), "autor_id"), false);
  assert.equal(consultas[1].opciones.method, "POST"); assert.equal(consultas[2].opciones.method, "PUT"); assert.equal(consultas[2].opciones.body, "{}");
  await assert.rejects(api.cargarMaterial(id(1), { accion: "registrar", metadatos: { nombre_original: "../archivo", tipo_contenido: "text/plain", tamano_bytes: 4 } }), { estado: 400 });
  assert.equal(consultas.length, 3);
});
