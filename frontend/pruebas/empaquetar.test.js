import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { empaquetar, validarConfiguracion } from "../herramientas/empaquetar.js";
const configuracion = { api_base: "https://abc.execute-api.us-east-2.amazonaws.com/desarrollo", acceso_base: "https://lms-prueba.auth.us-east-2.amazoncognito.com", cliente_id: "abc123", region: "us-east-2" };
async function preparar(datos = configuracion) {
  const carpeta = await mkdtemp(join(tmpdir(), "lms-paquete-")), archivo = join(carpeta, "entrada.json"), destino = join(carpeta, "interfaz");
  await writeFile(archivo, JSON.stringify(datos)); return { archivo, destino, carpeta };
}
test("Empaqueta los archivos de la interfaz y verifica cada hash sin incluir herramientas ni pruebas", async () => {
  const p = await preparar(); const resultado = await empaquetar({ configuracion: p.archivo, destino: p.destino });
  const manifiesto = JSON.parse(await readFile(join(p.destino, "manifiesto.json"), "utf8"));
  assert.equal(resultado.archivos, manifiesto.archivos.length);
  assert.deepEqual((await readdir(p.destino)).sort(), ["configuracion.json", "estilos.css", "index.html", "manifiesto.json", "src"]);
  assert.ok(manifiesto.archivos.some(a => a.ruta === "src/gestion_perfil.js"));
  for (const archivo of manifiesto.archivos) {
    const contenido = await readFile(join(p.destino, archivo.ruta)); assert.equal(contenido.length, archivo.bytes);
    assert.equal(createHash("sha256").update(contenido).digest("hex"), archivo.sha256);
    assert.ok(!/pruebas|herramientas|node_modules|\.env|package\.json/.test(archivo.ruta));
  }
  assert.deepEqual(JSON.parse(await readFile(join(p.destino, "configuracion.json"), "utf8")), { api_base: configuracion.api_base, acceso_base: configuracion.acceso_base, cliente_id: "abc123" });
});
test("Acepta la salida JSON de Terraform y publica solo los tres campos necesarios", async () => {
  const entrada = { frontend_configuracion: { value: { ...configuracion, pool_id: "pool", retorno_ruta: "/acceso/retorno", campo_ajeno: "excluir" } }, otro_recurso: { value: "excluir" } };
  assert.deepEqual(Object.keys(validarConfiguracion(entrada)).sort(), ["acceso_base", "api_base", "cliente_id"]);
});
test("Rechaza regiones ajenas, HTTP, credenciales y configuracion incompleta", () => {
  for (const cambio of [{ region: "us-east-1" }, { api_base: "http://localhost:3000" }, { api_base: "https://usuario:clave@api.ejemplo.com" },
    { api_base: "https://abc.execute-api.us-east-1.amazonaws.com" }, { api_base: "https://api.ejemplo.com/?token=valor" },
    { acceso_base: "https://otro.ejemplo.com" }, { acceso_base: configuracion.acceso_base + "/ruta" }, { cliente_id: null }, { retorno_ruta: "/otra" }]) {
    assert.throws(() => validarConfiguracion({ ...configuracion, ...cambio }));
  }
  assert.throws(() => validarConfiguracion(null));
});
test("No sobrescribe un paquete existente", async () => {
  const p = await preparar(); await empaquetar({ configuracion: p.archivo, destino: p.destino });
  await writeFile(join(p.destino, "conservar.txt"), "conservar");
  await assert.rejects(empaquetar({ configuracion: p.archivo, destino: p.destino }), e => e.code === "EEXIST");
  assert.equal(await readFile(join(p.destino, "conservar.txt"), "utf8"), "conservar");
});
test("Rechaza destinos que reemplazarian el codigo fuente", async () => {
  const p = await preparar(), fuente = fileURLToPath(new URL("../", import.meta.url));
  for (const destino of [fuente, resolve(fuente, ".."), join(fuente, "src"), join(fuente, "pruebas", "salida")]) {
    await assert.rejects(empaquetar({ configuracion: p.archivo, destino }), /codigo del proyecto/);
  }
});
test("Una configuracion invalida no crea el destino", async () => {
  const p = await preparar({ api_base: null }); await assert.rejects(empaquetar({ configuracion: p.archivo, destino: p.destino }));
  await assert.rejects(readdir(p.destino), e => e.code === "ENOENT");
  await writeFile(p.archivo, " ".repeat(16385)); await assert.rejects(empaquetar({ configuracion: p.archivo, destino: p.destino }), /16384/);
});
test("La configuracion publica es determinista y no modifica la entrada", () => {
  const copia = structuredClone(configuracion); assert.deepEqual(validarConfiguracion(configuracion), validarConfiguracion(copia)); assert.deepEqual(configuracion, copia);
});
