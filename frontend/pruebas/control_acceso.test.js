import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlAcceso } from "../src/control_acceso.js";

function preparar(cambios = {}) {
  const vistas = [];
  const destinos = [];
  const pasos = [];
  const sesion = {
    iniciarAcceso: async () => "https://acceso.ejemplo.com/oauth2/authorize",
    completarAcceso: async () => { pasos.push("intercambiar"); },
    cerrarSesion: () => { pasos.push("cerrar"); return "https://acceso.ejemplo.com/logout"; }
  };
  const control = crearControlAcceso({
    sesion, api: { obtenerPerfil: async () => { pasos.push("perfil"); return { usuario: { nombre: "Estudiante" } }; } },
    mostrar: vista => vistas.push(vista), navegar: destino => destinos.push(destino),
    limpiarRetorno: () => pasos.push("limpiar"), ...cambios
  });
  return { control, vistas, destinos, pasos, sesion };
}

test("El boton de acceso abre la autorizacion de Cognito", async () => {
  const ctx = preparar();
  assert.equal(await ctx.control.iniciar(), true);
  assert.deepEqual(ctx.destinos, ["https://acceso.ejemplo.com/oauth2/authorize"]);
  assert.equal(ctx.vistas[0].estado, "cargando");
});

test("Limpia la URL antes del intercambio y confirma el perfil antes de mostrar la sesion", async () => {
  const ctx = preparar();
  assert.equal(await ctx.control.completar("https://campus.ejemplo.com/acceso/retorno?code=privado"), true);
  assert.deepEqual(ctx.pasos, ["limpiar", "intercambiar", "perfil"]);
  assert.equal(ctx.vistas.at(-1).estado, "autenticada");
  assert.equal(ctx.vistas.at(-1).perfil.nombre, "Estudiante");
  assert.ok(!JSON.stringify(ctx.vistas).includes("privado"));
});

test("Un perfil rechazado limpia la sesion y muestra un error controlado", async () => {
  for (const obtenerPerfil of [async () => null, async () => ({ usuario: {} }), async () => { throw new Error("credencial-privada"); }]) {
    const ctx = preparar({ api: { obtenerPerfil } });
    assert.equal(await ctx.control.completar("retorno"), false);
    assert.ok(ctx.pasos.includes("cerrar"));
    assert.equal(ctx.vistas.at(-1).estado, "error");
    assert.ok(!JSON.stringify(ctx.vistas).includes("credencial-privada"));
  }
});

test("Evita iniciar solicitudes duplicadas mientras el acceso esta pendiente", async () => {
  let resolver;
  let intentos = 0;
  const ctx = preparar({ sesion: { iniciarAcceso: () => { intentos++; return new Promise(resolve => { resolver = resolve; }); } } });
  const pendiente = ctx.control.iniciar();
  assert.equal(await ctx.control.iniciar(), false);
  assert.equal(intentos, 1);
  resolver("https://acceso.ejemplo.com");
  assert.equal(await pendiente, true);
});

test("La salida impide que un perfil tardio vuelva a mostrar la sesion como activa", async () => {
  let resolver;
  const ctx = preparar({ api: { obtenerPerfil: () => new Promise(resolve => { resolver = resolve; }) } });
  const pendiente = ctx.control.completar("retorno");
  await Promise.resolve();
  assert.equal(ctx.control.salir(), true);
  resolver({ usuario: { nombre: "Estudiante" } });
  assert.equal(await pendiente, false);
  assert.ok(ctx.vistas.every(vista => vista.estado !== "autenticada"));
  assert.equal(ctx.destinos.at(-1), "https://acceso.ejemplo.com/logout");
});

test("Contiene fallos de acceso y navegacion sin mostrar errores internos", async () => {
  for (const cambios of [
    { sesion: { iniciarAcceso: async () => { throw new Error("dato-privado"); } } },
    { navegar: () => { throw new Error("dato-privado"); } }
  ]) {
    const ctx = preparar(cambios);
    assert.equal(await ctx.control.iniciar(), false);
    assert.equal(ctx.vistas.at(-1).estado, "error");
    assert.ok(!JSON.stringify(ctx.vistas).includes("dato-privado"));
  }
});
