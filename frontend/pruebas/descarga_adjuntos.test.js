import { test } from "node:test";
import assert from "node:assert/strict";
import { crearControlAdjuntos } from "../src/control_adjuntos.js";
import { crearClienteApi } from "../src/cliente_api.js";

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const seleccion = { cursoId: id(1), tareaId: id(2), entregaId: id(3), institucionId: id(4), limite: "2020-01-01T00:00:00Z" };
const archivo = { id: id(5), nombre_original: "respuesta.pdf", tipo_contenido: "application/pdf", tamano_bytes: "100", estado: "disponible" };
const enlace = () => ({ metodo: "GET", vence_en_segundos: 300,
  url: `https://lms-materiales.s3.us-east-2.amazonaws.com/instituciones/${id(4)}/entregas/${id(3)}/archivos/${id(5)}?X-Amz-Expires=300&X-Amz-Signature=${"a".repeat(64)}` });
function preparar({ respuesta = async () => ({ descarga: enlace() }), estado = "disponible" } = {}) {
  const llamadas = [];
  const vistas = [];
  const descargas = [];
  const permisos = [];
  const control = crearControlAdjuntos({
    api: { adjuntos: async (curso, tarea, opciones = {}) => {
      llamadas.push({ curso, tarea, opciones });
      return opciones.accion === "descarga" ? respuesta() : { archivos: [{ ...archivo, estado }], siguiente: null };
    } }, mostrar: vista => vistas.push(vista), descargar: url => descargas.push(url), alPerderAcceso: codigo => permisos.push(codigo)
  });
  return { control, llamadas, vistas, descargas, permisos };
}

test("Descarga un adjunto disponible aunque haya vencido la tarea y no conserva su URL en la vista", async () => {
  const p = preparar();
  await p.control.abrir(seleccion);
  assert.equal(await p.control.descargar(id(5)), true);
  assert.deepEqual(p.descargas, [enlace().url]);
  assert.deepEqual(p.llamadas[1], { curso: id(1), tarea: id(2), opciones: { accion: "descarga", archivoId: id(5) } });
  assert.equal(JSON.stringify(p.vistas).includes("X-Amz-Signature"), false);
});

test("No solicita descargas de archivos pendientes ni ajenos al listado", async () => {
  const p = preparar({ estado: "pendiente" });
  await p.control.abrir(seleccion);
  assert.equal(await p.control.descargar(id(5)), false);
  assert.equal(await p.control.descargar(id(8)), false);
  assert.equal(p.llamadas.length, 1);
});

test("Rechaza URLs de otra entrega, institucion, region o protocolo y firmas ambiguas", async () => {
  const original = enlace();
  for (const cambio of [
    { url: original.url.replace(id(3), id(9)) }, { url: original.url.replace(id(4), id(9)) },
    { url: original.url.replace(id(5), id(9)) }, { url: original.url.replace("us-east-2", "us-east-1") },
    { url: original.url.replace("https:", "http:") }, { url: original.url + "#fragmento" },
    { url: original.url + "&X-Amz-Expires=300" }, { url: original.url + "&X-Amz-Signature=" + "b".repeat(64) },
    { metodo: "PUT" }, { vence_en_segundos: 301 }, { vence_en_segundos: 100 }, { url: "https://otro.ejemplo/archivo" }
  ]) {
    const p = preparar({ respuesta: async () => ({ descarga: { ...original, ...cambio } }) });
    await p.control.abrir(seleccion);
    assert.equal(await p.control.descargar(id(5)), false);
    assert.deepEqual(p.descargas, []);
  }
});

test("Cambiar de entrega descarta el enlace que llegue tarde y evita solicitudes duplicadas", async () => {
  let resolver;
  const p = preparar({ respuesta: () => new Promise(r => { resolver = r; }) });
  await p.control.abrir(seleccion);
  const proceso = p.control.descargar(id(5));
  assert.equal(await p.control.descargar(id(5)), false);
  await p.control.abrir({ ...seleccion, entregaId: id(9) });
  resolver({ descarga: enlace() });
  assert.equal(await proceso, false);
  assert.deepEqual(p.descargas, []);
});

test("Los fallos no abren descargas ni exponen errores internos y la falta de permisos limpia la vista", async () => {
  for (const estado of [404, 500, 401, 403]) {
    const p = preparar({ respuesta: async () => { throw Object.assign(new Error("detalle privado"), { estado }); } });
    await p.control.abrir(seleccion);
    assert.equal(await p.control.descargar(id(5)), false);
    assert.deepEqual(p.descargas, []);
    assert.equal(JSON.stringify(p.vistas).includes("detalle privado"), false);
    if ([401, 403].includes(estado)) {
      assert.deepEqual(p.permisos, [estado]);
      assert.equal(p.vistas.at(-1).activa, false);
    }
  }
});

test("La API solicita el enlace mediante GET autenticado sin cuerpo y valida el identificador", async () => {
  const llamadas = [];
  const api = crearClienteApi({ urlBase: "https://api.ejemplo.com/etapa", obtenerToken: () => "token",
    solicitar: async (url, opciones) => { llamadas.push({ url, opciones }); return new Response("{}", { headers: { "Content-Type": "application/json" } }); } });
  await api.adjuntos(id(1), id(2), { accion: "descarga", archivoId: id(5) });
  assert.equal(llamadas[0].url, `https://api.ejemplo.com/etapa/api/archivos/cursos/${id(1)}/tareas/${id(2)}/mi-entrega/${id(5)}/descarga`);
  assert.equal(llamadas[0].opciones.method, "GET");
  assert.equal(llamadas[0].opciones.body, undefined);
  assert.equal(llamadas[0].opciones.headers.Authorization, "Bearer token");
  await assert.rejects(api.adjuntos(id(1), id(2), { accion: "descarga", archivoId: "../otro" }), { estado: 400 });
  assert.equal(llamadas.length, 1);
});
