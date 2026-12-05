const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { PGlite } = require("@electric-sql/pglite");
const { ejecutarPublicacionEventos } = require("../src/publicar_eventos_tareas");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("La ejecucion rechaza una configuracion invalida antes de abrir recursos", async () => {
  let aperturas = 0;
  const abrir = () => { aperturas++; throw new Error("No debe abrir"); };
  for (const opciones of [{ institucionId: "invalido" }, { institucionId: null }, { institucionId, limite: 0 }, { institucionId, limite: 11 }, { institucionId, limite: "2" }, { institucionId, limite: 1.5 }]) await assert.rejects(ejecutarPublicacionEventos({ ...opciones, abrirPool: abrir, crearEmisor: abrir }), /Configure/);
  assert.equal(aperturas, 0);
});

test("Cierra el emisor si falla la apertura de la base de datos", async () => {
  let cerrado = false;
  const fallo = new Error("Base de datos no disponible");
  await assert.rejects(ejecutarPublicacionEventos({ institucionId, abrirPool: () => { throw fallo; }, crearEmisor: () => ({ cerrar: () => { cerrado = true; } }) }), error => error === fallo);
  assert.equal(cerrado, true);
});

test("Intenta ambos cierres y conserva el error original del procesamiento", async () => {
  let poolCerrado = false;
  let emisorCerrado = false;
  const fallo = new Error("Fallo de conexion original");
  await assert.rejects(ejecutarPublicacionEventos({
    institucionId,
    abrirPool: () => ({ connect: async () => { throw fallo; }, end: async () => { poolCerrado = true; throw new Error("Fallo secundario de cierre"); } }),
    crearEmisor: () => ({ enviarTareaPublicada: async () => {}, cerrar: () => { emisorCerrado = true; } })
  }), error => error === fallo);
  assert.equal(poolCerrado, true);
  assert.equal(emisorCerrado, true);
});

test("El comando devuelve un error sin imprimir configuracion privada", () => {
  const resultado = spawnSync(process.execPath, [path.join(__dirname, "../src/publicar_eventos_tareas.js")], {
    env: { ...process.env, LMS_INSTITUCION_ID: "invalido", EVENTOS_LIMITE: "10", PGPASSWORD: "clave-privada-de-prueba" }, encoding: "utf8"
  });
  assert.equal(resultado.status, 1);
  assert.equal(resultado.stdout, "");
  assert.ok(resultado.stderr.includes("No se pudieron enviar los eventos pendientes."));
  assert.ok(!resultado.stderr.includes("clave-privada"));
});

test("El comando procesa el limite solicitado, cierra recursos y permite continuar pendientes", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion')", [institucionId]);
  const docente = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucionId])).rows[0].id;
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionId])).rows[0].id;
  for (let indice = 0; indice < 2; indice++) {
    const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, publicada, fecha_limite) VALUES ($1, $2, $3, 'Tarea', true, clock_timestamp() + interval '1 day') RETURNING id", [institucionId, curso, docente])).rows[0].id;
    await datos.query("INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id) VALUES ($1, $2)", [institucionId, tarea]);
  }
  await datos.exec("SET ROLE lms_aplicacion");
  let poolsCerrados = 0;
  let emisoresCerrados = 0;
  const enviados = [];
  const opciones = {
    institucionId, limite: 1,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }), end: async () => { poolsCerrados++; } }),
    crearEmisor: () => ({ enviarTareaPublicada: async evento => { enviados.push(evento.evento_id); return { evento_id: evento.evento_id, confirmacion_id: "confirmado" }; }, cerrar: () => { emisoresCerrados++; } })
  };
  assert.deepEqual(await ejecutarPublicacionEventos(opciones), { enviados: 1 });
  assert.deepEqual(await ejecutarPublicacionEventos(opciones), { enviados: 1 });
  assert.deepEqual(await ejecutarPublicacionEventos(opciones), { enviados: 0 });
  assert.equal(new Set(enviados).size, 2);
  assert.equal(poolsCerrados, 3);
  assert.equal(emisoresCerrados, 3);
});
