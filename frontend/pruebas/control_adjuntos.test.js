import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlAdjuntos, validarCarga } from "../src/control_adjuntos.js";
import { crearClienteApi } from "../src/cliente_api.js";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seleccion = { cursoId: id(1), tareaId: id(2), entregaId: id(3), institucionId: id(4), limite: "2030-01-01T00:00:00Z" };
const archivo = () => new File(["hola"], "respuesta.txt", { type: "text/plain" });
const registro = estado => ({ id: id(5), entrega_id: id(3), nombre_original: "respuesta.txt", tipo_contenido: "text/plain", tamano_bytes: "4", estado });
function carga() {
  return { metodo: "PUT", vence_en_segundos: 300,
    url: `https://lms-materiales.s3.us-east-2.amazonaws.com/instituciones/${id(4)}/entregas/${id(3)}/archivos/${id(5)}?X-Amz-Expires=300&X-Amz-Signature=${"a".repeat(64)}`,
    encabezados: { "Content-Type": "text/plain", "Content-Length": "4", "If-None-Match": "*" } };
}
function preparar({ solicitar = async () => ({ ok: true }), llamada = async () => null } = {}) {
  const llamadas = [];
  const vistas = [];
  const api = { adjuntos: async (curso, tarea, opciones = {}) => {
    llamadas.push({ curso, tarea, ...opciones });
    const especial = await llamada(opciones);
    if (especial) return especial;
    if (opciones.accion === "registrar") return { archivo: registro("pendiente") };
    if (opciones.accion === "carga") return { carga: carga() };
    if (opciones.accion === "confirmacion") return { archivo: registro("disponible") };
    return { archivos: [], siguiente: null };
  } };
  const control = crearControlAdjuntos({ api, solicitar, mostrar: v => vistas.push(v), reloj: () => Date.parse("2026-01-01") });
  return { control, llamadas, vistas };
}

test("Registra, sube el archivo sin Bearer ni Content-Length manual y confirma el recibo", async () => {
  let opciones;
  const p = preparar({ solicitar: async (url, o) => { opciones = o; assert.equal(url, carga().url); return { ok: true }; } });
  await p.control.abrir(seleccion);
  const fichero = archivo();
  assert.equal(await p.control.subir(fichero), true);
  assert.deepEqual(p.llamadas.map(c => c.accion), [undefined, "registrar", "carga", "confirmacion"]);
  assert.equal(opciones.body, fichero);
  assert.deepEqual(opciones.headers, { "Content-Type": "text/plain", "If-None-Match": "*" });
  assert.equal(opciones.credentials, "omit");
  assert.equal(opciones.redirect, "error");
  assert.equal(p.vistas.at(-1).archivos[0].estado, "disponible");
  assert.equal(p.vistas.at(-1).pendiente, false);
});

test("Una respuesta perdida conserva el identificador y permite comprobar sin volver a subir", async () => {
  let subidas = 0;
  const p = preparar({ solicitar: async () => { subidas++; throw new Error("red"); } });
  await p.control.abrir(seleccion);
  assert.equal(await p.control.subir(archivo()), false);
  assert.equal(p.vistas.at(-1).pendiente, true);
  assert.equal(await p.control.comprobar(), true);
  assert.equal(subidas, 1);
  assert.equal(p.llamadas.filter(c => c.accion === "registrar").length, 1);
});

test("El reintento explicito utiliza el mismo registro y admite comprobar un pendiente tras recargar", async () => {
  let intentos = 0;
  const p = preparar({ solicitar: async () => { if (++intentos === 1) throw new Error(); return { ok: true }; } });
  await p.control.abrir(seleccion);
  const fichero = archivo();
  await p.control.subir(fichero);
  assert.equal(await p.control.subir(fichero), true);
  assert.equal(p.llamadas.filter(c => c.accion === "registrar").length, 1);
  const recargado = preparar({ llamada: async o => !o.accion ? { archivos: [registro("pendiente")], siguiente: null } : null });
  await recargado.control.abrir(seleccion);
  assert.equal(await recargado.control.comprobar(id(5)), true);
});

test("Rechaza enlaces ajenos, encabezados cambiados y vencimientos incoherentes antes de subir", () => {
  const correcta = carga();
  assert.equal(validarCarga(correcta, seleccion, id(5), archivo()), correcta.url);
  for (const cambio of [
    { url: correcta.url.replace(id(3), id(8)) }, { url: correcta.url.replace("us-east-2", "us-east-1") },
    { url: correcta.url.replace("https:", "http:") }, { metodo: "GET" }, { vence_en_segundos: 301 },
    { url: correcta.url + "&X-Amz-Expires=300" }, { encabezados: { ...correcta.encabezados, Authorization: "secreto" } },
    { encabezados: { ...correcta.encabezados, "Content-Length": "5" } }
  ]) assert.throws(() => validarCarga({ ...correcta, ...cambio }, seleccion, id(5), archivo()));
});

test("Cambiar de entrega descarta respuestas tardias e impide iniciar su carga", async () => {
  let resolver;
  const p = preparar({ llamada: o => o.accion === "registrar" ? new Promise(r => { resolver = r; }) : null });
  await p.control.abrir(seleccion);
  const proceso = p.control.subir(archivo());
  p.control.limpiar();
  resolver({ archivo: registro("pendiente") });
  assert.equal(await proceso, false);
  assert.equal(p.llamadas.some(c => c.accion === "carga"), false);
  assert.equal(p.vistas.at(-1).activa, false);
});

test("Bloquea envios duplicados mientras carga y entregas vencidas", async () => {
  let resolver;
  const p = preparar({ solicitar: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(seleccion);
  const proceso = p.control.subir(archivo());
  while (!resolver) await new Promise(r => setImmediate(r));
  assert.equal(await p.control.subir(archivo()), false);
  resolver({ ok: true });
  await proceso;
  await p.control.abrir({ ...seleccion, entregaId: id(9), limite: "2020-01-01T00:00:00Z" });
  assert.equal(await p.control.subir(archivo()), false);
});

test("La API valida metadatos y envia solo los tres campos autorizados", async () => {
  const peticiones = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token",
    solicitar: async (url, opciones) => { peticiones.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } }); } });
  const metadatos = { nombre_original: "respuesta.txt", tipo_contenido: "text/plain", tamano_bytes: 4 };
  await api.adjuntos(id(1), id(2), { accion: "registrar", metadatos: { ...metadatos, usuario_id: id(8) } });
  assert.deepEqual(JSON.parse(peticiones[0].opciones.body), metadatos);
  await api.adjuntos(id(1), id(2), { accion: "confirmacion", archivoId: id(5) });
  assert.equal(peticiones[1].opciones.method, "PUT");
  assert.equal(peticiones[1].opciones.body, "{}");
  for (const cambio of [{ tamano_bytes: 0 }, { nombre_original: "../secreto" }, { tipo_contenido: "invalido" }]) {
    await assert.rejects(api.adjuntos(id(1), id(2), { accion: "registrar", metadatos: { ...metadatos, ...cambio } }), { estado: 400 });
  }
  await assert.rejects(api.adjuntos("otro", id(2)), { estado: 400 });
  assert.equal(peticiones.length, 2);
});

test("Un rechazo de confirmacion mantiene pendiente el archivo y no lo muestra disponible", async () => {
  const p = preparar({ llamada: async o => { if (o.accion === "confirmacion") throw Object.assign(new Error(), { estado: 409 }); } });
  await p.control.abrir(seleccion);
  assert.equal(await p.control.subir(archivo()), false);
  assert.equal(p.vistas.at(-1).archivos[0].estado, "pendiente");
  assert.equal(p.vistas.at(-1).pendiente, true);
});

test("Perder permisos borra la seleccion y comunica el cierre de acceso", async () => {
  let codigo;
  let vista;
  const control = crearControlAdjuntos({ api: { adjuntos: async () => { throw { estado: 403 }; } },
    mostrar: v => { vista = v; }, alPerderAcceso: e => { codigo = e; } });
  assert.equal(await control.abrir(seleccion), false);
  assert.equal(codigo, 403);
  assert.equal(vista.activa, false);
  assert.deepEqual(vista.archivos, []);
});

test("Limpiar la sesion cancela la transferencia y descarta su respuesta tardia", async () => {
  let opciones;
  let resolver;
  const p = preparar({ solicitar: (url, o) => { opciones = o; return new Promise(r => { resolver = r; }); } });
  await p.control.abrir(seleccion);
  const proceso = p.control.subir(archivo());
  while (!resolver) await new Promise(r => setImmediate(r));
  p.control.limpiar();
  assert.equal(opciones.signal.aborted, true);
  resolver({ ok: true });
  assert.equal(await proceso, false);
  assert.equal(p.llamadas.some(c => c.accion === "confirmacion"), false);
});
