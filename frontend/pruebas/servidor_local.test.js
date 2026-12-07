import assert from "node:assert/strict";
import { test } from "node:test";
import { crearAtendedorInterfaz } from "../herramientas/servidor_local.js";

function respuesta() {
  return {
    cabeceras: {}, estado: null, contenido: null,
    setHeader(nombre, valor) { this.cabeceras[nombre] = valor; },
    writeHead(estado) { this.estado = estado; },
    end(contenido) { this.contenido = contenido; }
  };
}

test("Sirve la pantalla y la ruta de retorno con las cabeceras del navegador", async () => {
  const atender = crearAtendedorInterfaz();
  for (const url of ["/", "/acceso/retorno?code=prueba&state=prueba"]) {
    const salida = respuesta();
    await atender({ method: "GET", url }, salida);
    assert.equal(salida.estado, 200);
    assert.match(salida.contenido.toString(), /<html lang="es">/);
    assert.equal(salida.cabeceras["Cache-Control"], "no-store");
    assert.equal(salida.cabeceras["Referrer-Policy"], "no-referrer");
    assert.match(salida.cabeceras["Content-Security-Policy"], /script-src 'self'/);
  }
});

test("Solo publica los archivos de la interfaz y rechaza metodos de escritura", async () => {
  let lecturas = 0;
  const atender = crearAtendedorInterfaz({ leer: async () => { lecturas++; return Buffer.from("contenido"); } });
  for (const url of ["/package.json", "/pruebas/control_acceso.test.js", "/../backend/package.json", "/%2e%2e/backend/package.json", "/.env"]) {
    const salida = respuesta();
    await atender({ method: "GET", url }, salida);
    assert.equal(salida.estado, 404);
  }
  const salida = respuesta();
  await atender({ method: "POST", url: "/" }, salida);
  assert.equal(salida.estado, 405);
  assert.equal(salida.cabeceras.Allow, "GET, HEAD");
  assert.equal(lecturas, 0);
});

test("HEAD conserva el tipo de contenido sin devolver el cuerpo", async () => {
  const salida = respuesta();
  await crearAtendedorInterfaz()({ method: "HEAD", url: "/estilos.css" }, salida);
  assert.equal(salida.estado, 200);
  assert.equal(salida.cabeceras["Content-Type"], "text/css; charset=utf-8");
  assert.equal(salida.contenido, undefined);
});

test("No expone detalles de los fallos de lectura", async () => {
  const salida = respuesta();
  await crearAtendedorInterfaz({ leer: async () => { throw new Error("ruta-privada"); } })({ method: "GET", url: "/" }, salida);
  assert.equal(salida.estado, 503);
  assert.equal(salida.contenido, undefined);
});
