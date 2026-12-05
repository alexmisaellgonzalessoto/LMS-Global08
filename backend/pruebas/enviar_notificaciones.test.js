const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { PGlite } = require("@electric-sql/pglite");
const { ejecutarEnvioNotificaciones } = require("../src/enviar_notificaciones");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("Valida la institucion y el limite antes de abrir recursos", async () => {
  let aperturas = 0;
  const abrir = () => { aperturas++; throw new Error("No debe abrir"); };
  for (const opciones of [{ institucionId: "invalido" }, { institucionId: null }, { institucionId, limite: 0 }, { institucionId, limite: 11 }, { institucionId, limite: "1" }, { institucionId, limite: 1.5 }]) await assert.rejects(ejecutarEnvioNotificaciones({ ...opciones, abrirPool: abrir, crearPublicador: abrir }), /Configure/);
  assert.equal(aperturas, 0);
});

test("Cierra el publicador si falla la apertura de la base de datos", async () => {
  let cerrado = false;
  const fallo = new Error("Base de datos no disponible");
  await assert.rejects(ejecutarEnvioNotificaciones({ institucionId, abrirPool: () => { throw fallo; }, crearPublicador: () => ({ cerrar: () => { cerrado = true; } }) }), error => error === fallo);
  assert.equal(cerrado, true);
});

test("Cierra ambos recursos y conserva el error original aunque falle un cierre", async () => {
  const fallo = new Error("Fallo original de conexion");
  let poolCerrado = false;
  let publicadorCerrado = false;
  await assert.rejects(ejecutarEnvioNotificaciones({
    institucionId,
    abrirPool: () => ({ connect: async () => { throw fallo; }, end: async () => { poolCerrado = true; throw new Error("Fallo secundario de cierre"); } }),
    crearPublicador: () => ({ enviar: async () => {}, cerrar: () => { publicadorCerrado = true; } })
  }), error => error === fallo);
  assert.equal(poolCerrado, true);
  assert.equal(publicadorCerrado, true);
});

test("El comando falla sin imprimir configuracion privada", () => {
  const resultado = spawnSync(process.execPath, [path.join(__dirname, "../src/enviar_notificaciones.js")], { env: { ...process.env, LMS_INSTITUCION_ID: "invalido", NOTIFICACIONES_LIMITE: "10", PGPASSWORD: "clave-privada-de-prueba" }, encoding: "utf8" });
  assert.equal(resultado.status, 1);
  assert.equal(resultado.stdout, "");
  assert.ok(resultado.stderr.includes("No se pudieron enviar las notificaciones pendientes."));
  assert.ok(!resultado.stderr.includes("clave-privada"));
});

test("La ejecucion procesa el limite indicado y continua sin repetir avisos confirmados", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion')", [institucionId]);
  const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'alumno@prueba.invalid', 'Alumno') RETURNING id", [institucionId])).rows[0].id;
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'estudiantes')", [institucionId, usuario]);
  const tema = "arn:aws:sns:us-east-2:123456789012:prueba";
  await datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [institucionId, usuario, tema]);
  for (let indice = 0; indice < 2; indice++) await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, gen_random_uuid(), 'Aviso', 'Contenido del aviso')", [institucionId, usuario]);
  await datos.exec("SET ROLE lms_aplicacion");
  let poolsCerrados = 0;
  let publicadoresCerrados = 0;
  const enviados = [];
  const opciones = {
    institucionId, limite: 1,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => { poolsCerrados++; } }),
    crearPublicador: () => ({ enviar: async (destino, aviso) => { assert.equal(destino, tema); enviados.push(aviso.id); return { notificacion_id: aviso.id, mensaje_id: "confirmado" }; }, cerrar: () => { publicadoresCerrados++; } })
  };
  assert.deepEqual(await ejecutarEnvioNotificaciones(opciones), { enviadas: 1 });
  assert.deepEqual(await ejecutarEnvioNotificaciones(opciones), { enviadas: 1 });
  assert.deepEqual(await ejecutarEnvioNotificaciones(opciones), { enviadas: 0 });
  assert.equal(enviados.length, 2);
  assert.equal(new Set(enviados).size, 2);
  assert.equal(poolsCerrados, 3);
  assert.equal(publicadoresCerrados, 3);
});
