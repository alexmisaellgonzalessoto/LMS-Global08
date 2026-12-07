import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { empaquetar } from "../herramientas/empaquetar.js";
import { verificarPaquete } from "../herramientas/verificar_paquete.js";
async function preparar() {
  const carpeta = await mkdtemp(join(tmpdir(), "lms-verificar-")), configuracion = join(carpeta, "entrada.json"), destino = join(carpeta, "interfaz");
  await writeFile(configuracion, JSON.stringify({ api_base: "https://api.ejemplo.com/desarrollo", acceso_base: "https://lms.auth.us-east-2.amazoncognito.com", cliente_id: "abc123" }));
  await empaquetar({ configuracion, destino }); return destino;
}
async function modificarManifiesto(base, transformar) {
  const ruta = join(base, "manifiesto.json"), datos = JSON.parse(await readFile(ruta, "utf8")); transformar(datos); await writeFile(ruta, JSON.stringify(datos));
}
test("Verifica el paquete completo generado por la herramienta", async () => {
  const destino = await preparar(), resultado = await verificarPaquete(destino); assert.ok(resultado.archivos > 20);
});
test("Detecta archivos modificados o eliminados despues de empaquetar", async () => {
  const destino = await preparar(); await writeFile(join(destino, "estilos.css"), "modificado");
  await assert.rejects(verificarPaquete(destino), /no coincide/);
  const otro = await preparar(); await unlink(join(otro, "src", "cliente_api.js")); await assert.rejects(verificarPaquete(otro), e => e.code === "ENOENT");
});
test("Rechaza archivos adicionales fuera del manifiesto", async () => {
  const destino = await preparar(); await writeFile(join(destino, ".env"), "ejemplo"); await assert.rejects(verificarPaquete(destino), /no figuran/);
});
test("Rechaza rutas que escapan del paquete y entradas duplicadas", async () => {
  for (const transformar of [m => { m.archivos[0].ruta = "../entrada.json"; }, m => m.archivos.push(m.archivos[0]), m => { m.archivos[0].bytes = -1; }, m => { m.version = 2; }]) {
    const destino = await preparar(); await modificarManifiesto(destino, transformar); await assert.rejects(verificarPaquete(destino), /manifiesto/);
  }
});
test("Detecta modulos faltantes aunque se eliminen tambien del manifiesto", async () => {
  const destino = await preparar(); await unlink(join(destino, "src", "cliente_api.js"));
  await modificarManifiesto(destino, m => { m.archivos = m.archivos.filter(a => a.ruta !== "src/cliente_api.js"); });
  await assert.rejects(verificarPaquete(destino), /Falta un modulo/);
});
test("Exige los archivos de entrada del sitio", async () => {
  const destino = await preparar(); await modificarManifiesto(destino, m => { m.archivos = m.archivos.filter(a => a.ruta !== "index.html"); });
  await assert.rejects(verificarPaquete(destino), /Falta un archivo necesario/);
});
test("No admite campos adicionales en la configuracion aun con una huella nueva", async () => {
  const destino = await preparar(), ruta = join(destino, "configuracion.json"), datos = JSON.parse(await readFile(ruta, "utf8"));
  datos.campo_ajeno = "excluir"; const contenido = Buffer.from(JSON.stringify(datos)); await writeFile(ruta, contenido);
  await modificarManifiesto(destino, m => { const entrada = m.archivos.find(a => a.ruta === "configuracion.json"); entrada.bytes = contenido.length; entrada.sha256 = createHash("sha256").update(contenido).digest("hex"); });
  await assert.rejects(verificarPaquete(destino), /campos ajenos/);
});
