const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { PGlite } = require("@electric-sql/pglite");
const { ejecutarRecordatoriosClases } = require("../src/ejecutar_recordatorios_clases");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("Valida la institucion y el limite antes de abrir la base de datos", async () => {
  let conexiones = 0;
  const abrirPool = () => { conexiones++; throw new Error("No debe conectar"); };
  for (const opciones of [{ institucionId: "invalido" }, { institucionId: null }, { institucionId, limite: 0 }, { institucionId, limite: 51 }, { institucionId, limite: "1" }, { institucionId, limite: 1.5 }]) await assert.rejects(ejecutarRecordatoriosClases({ ...opciones, abrirPool }), /Configure/);
  assert.equal(conexiones, 0);
});

test("Cierra la conexion sin ocultar el error original si tambien falla el cierre", async () => {
  const fallo = new Error("Fallo de conexion original");
  let cerrado = false;
  await assert.rejects(ejecutarRecordatoriosClases({ institucionId, abrirPool: () => ({ connect: async () => { throw fallo; }, end: async () => { cerrado = true; throw new Error("Fallo de cierre"); } }) }), error => error === fallo);
  assert.equal(cerrado, true);
});

test("El comando rechaza configuracion incorrecta sin revelar datos privados", () => {
  const resultado = spawnSync(process.execPath, [path.join(__dirname, "../src/ejecutar_recordatorios_clases.js")], { env: { ...process.env, LMS_INSTITUCION_ID: "invalido", RECORDATORIOS_LIMITE: "50", PGPASSWORD: "clave-privada-de-prueba" }, encoding: "utf8" });
  assert.equal(resultado.status, 1);
  assert.equal(resultado.stdout, "");
  assert.ok(resultado.stderr.includes("No se pudieron generar los recordatorios de clases."));
  assert.ok(!resultado.stderr.includes("clave-privada"));
});

test("Los lotes avanzan entre clases pendientes sin repetir horarios ya recordados", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const otraInstitucion = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionId, otraInstitucion]);
  const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'alumno@prueba.invalid', 'Alumno') RETURNING id", [institucionId])).rows[0].id;
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'estudiantes')", [institucionId, usuario]);
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionId])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [otraInstitucion])).rows[0].id;
  const cursoInactivo = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre, activo) VALUES ($1, 'INACTIVO', 'Curso inactivo', false) RETURNING id", [institucionId])).rows[0].id;
  await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionId, curso, usuario]);
  const clases = [];
  for (const [entidad, idCurso, minutos] of [[institucionId, curso, 5], [institucionId, curso, 6], [institucionId, curso, 7], [institucionId, curso, 30], [institucionId, curso, -30], [otraInstitucion, cursoAjeno, 5], [institucionId, cursoInactivo, 5]]) clases.push((await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase', clock_timestamp() + $3::int * interval '1 minute', clock_timestamp() + ($3::int + 60) * interval '1 minute') RETURNING id", [entidad, idCurso, minutos])).rows[0].id);
  await datos.exec("SET ROLE lms_aplicacion");
  let cierres = 0;
  let fallo = false;
  const abrirPool = () => ({ connect: async () => ({ query: async (sql, parametros) => { if (fallo && sql.includes("INSERT INTO notificaciones")) throw new Error("Fallo al crear avisos"); return datos.query(sql, parametros); }, release: () => {} }), end: async () => { cierres++; } });
  const opciones = { institucionId, limite: 1, abrirPool };
  const consultar = async tabla => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionId]);
    return (await datos.query(`SELECT * FROM ${tabla}`)).rows;
  };

  await t.test("Procesa cada clase una sola vez y omite fechas o cursos fuera de alcance", async () => {
    for (let indice = 0; indice < 3; indice++) assert.deepEqual(await ejecutarRecordatoriosClases(opciones), { clases_revisadas: 1, notificaciones_creadas: 1 });
    assert.deepEqual(await ejecutarRecordatoriosClases(opciones), { clases_revisadas: 0, notificaciones_creadas: 0 });
    assert.deepEqual((await consultar("recordatorios_clases")).map(fila => fila.clase_id).sort(), clases.slice(0, 3).sort());
    assert.equal((await consultar("notificaciones")).length, 3);
    assert.equal(cierres, 4);
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [otraInstitucion]);
    assert.equal((await datos.query("SELECT id FROM recordatorios_clases")).rows.length, 0);
  });

  await t.test("Un horario modificado vuelve a ser elegible y el fallo queda disponible para reintentar", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE clases SET inicio = clock_timestamp() + interval '8 minutes', fin = clock_timestamp() + interval '68 minutes' WHERE id = $1", [clases[0]]);
    await datos.exec("SET ROLE lms_aplicacion");
    fallo = true;
    await assert.rejects(ejecutarRecordatoriosClases(opciones), /Fallo al crear avisos/);
    assert.equal((await consultar("recordatorios_clases")).length, 3);
    fallo = false;
    assert.deepEqual(await ejecutarRecordatoriosClases(opciones), { clases_revisadas: 1, notificaciones_creadas: 1 });
    assert.deepEqual(await ejecutarRecordatoriosClases(opciones), { clases_revisadas: 0, notificaciones_creadas: 0 });
    assert.equal((await consultar("notificaciones")).length, 4);
    assert.equal(cierres, 7);
  });

  await t.test("Una institucion inactiva no procesa sus clases", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE clases SET inicio = clock_timestamp() + interval '9 minutes', fin = clock_timestamp() + interval '69 minutes' WHERE id = $1", [clases[0]]);
    await datos.query("UPDATE instituciones SET activa = false WHERE id = $1", [institucionId]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual(await ejecutarRecordatoriosClases(opciones), { clases_revisadas: 0, notificaciones_creadas: 0 });
  });
});
