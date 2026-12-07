import { test } from "node:test";
import assert from "node:assert/strict";
import { crearReproductorClase } from "../src/reproductor_clase.js";
import { crearClienteApi } from "../src/cliente_api.js";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const enlace = () => ({ formato: "HLS", vence_en_segundos: 300,
  url: "https://b-123.kinesisvideo.us-east-2.amazonaws.com/hls/v1/getHLSMasterPlaylist.m3u8?SessionToken=temporal" });
function preparar({ respuesta = async () => enlace(), nativo = true, cargarHls = async () => { throw new Error(); } } = {}) {
  const vistas = [], llamadas = [], permisos = [];
  let temporizador, demoras;
  const video = { src: "", pausas: 0, addEventListener() {}, canPlayType: () => nativo ? "probably" : "",
    pause() { this.pausas++; }, removeAttribute() { this.src = ""; }, load() {}, getAttribute() { return this.src; } };
  const control = crearReproductorClase({ video, cargarHls, api: { reproducirSesion: async (...args) => { llamadas.push(args); return respuesta(); } },
    mostrar: v => vistas.push(v), alPerderAcceso: c => permisos.push(c),
    programar: (accion, demora) => { temporizador = accion; demoras = demora; return 1; }, cancelar() {} });
  return { control, video, vistas, llamadas, permisos, vencer: () => temporizador(), demora: () => demoras };
}
test("Prepara HLS nativo sin conservar el enlace en la vista y lo elimina al vencer", async () => {
  const p = preparar(); p.control.seleccionar(id(1), id(2), true);
  assert.equal(await p.control.reproducir(), true);
  assert.equal(p.video.src, enlace().url);
  assert.equal(JSON.stringify(p.vistas).includes("SessionToken"), false);
  assert.equal(p.demora(), 300000);
  p.vencer();
  assert.equal(p.video.src, "");
  assert.equal(p.vistas.at(-1).estado, "vencida");
});
test("Usa HLS.js cuando esta soportado y destruye el reproductor al cambiar de clase", async () => {
  let destruido = false, fuente, medio;
  class Hls {
    static isSupported() { return true; }
    static Events = { ERROR: "error" };
    on() {}
    loadSource(url) { fuente = url; }
    attachMedia(video) { medio = video; }
    destroy() { destruido = true; }
  }
  const p = preparar({ nativo: false, cargarHls: async () => ({ default: Hls }) });
  p.control.seleccionar(id(1), id(2), true);
  assert.equal(await p.control.reproducir(), true);
  assert.equal(fuente, enlace().url); assert.equal(medio, p.video);
  p.control.seleccionar(id(1), id(3), false);
  assert.equal(destruido, true); assert.equal(p.vistas.at(-1).disponible, false);
});
test("Rechaza enlaces de otra region, protocolo, ruta o token ambiguo", async () => {
  for (const cambio of [{ formato: "otro" }, { vence_en_segundos: 301 },
    { url: enlace().url.replace("us-east-2", "us-east-1") }, { url: enlace().url.replace("https:", "http:") },
    { url: enlace().url + "&SessionToken=otro" }, { url: enlace().url.replace("SessionToken=temporal", "SessionToken=") },
    { url: "https://otro.ejemplo/video?SessionToken=x" }]) {
    const p = preparar({ respuesta: async () => ({ ...enlace(), ...cambio }) });
    p.control.seleccionar(id(1), id(2), true);
    assert.equal(await p.control.reproducir(), false); assert.equal(p.video.src, "");
  }
});
test("No reproduce sesiones inactivas ni respuestas que llegan despues de cerrar la sesion", async () => {
  let resolver;
  const p = preparar({ respuesta: () => new Promise(r => { resolver = r; }) });
  assert.equal(await p.control.reproducir(), false);
  p.control.seleccionar(id(1), id(2), true);
  const proceso = p.control.reproducir();
  assert.equal(await p.control.reproducir(), false);
  p.control.limpiar(); resolver(enlace());
  assert.equal(await proceso, false); assert.equal(p.video.src, "");
});
test("Contiene errores de permisos, disponibilidad y compatibilidad", async () => {
  for (const estado of [401, 403, 404, 409, 503]) {
    const p = preparar({ respuesta: async () => { throw { estado }; } });
    p.control.seleccionar(id(1), id(2), true);
    assert.equal(await p.control.reproducir(), false);
    assert.equal(p.video.src, "");
    if ([401, 403].includes(estado)) assert.deepEqual(p.permisos, [estado]);
  }
  const p = preparar({ nativo: false }); p.control.seleccionar(id(1), id(2), true);
  assert.equal(await p.control.reproducir(), false);
});
test("Solicita el enlace por GET autenticado sin enviar credenciales al reproductor", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token", solicitar: async (url, opciones) => {
    llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } });
  await api.reproducirSesion(id(1), id(2));
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/streaming/cursos/${id(1)}/clases/${id(2)}/sesion/reproduccion`);
  assert.equal(llamadas[0].opciones.method, "GET");
  await assert.rejects(api.reproducirSesion("otro", id(2)), { estado: 400 });
  assert.equal(llamadas.length, 1);
});
