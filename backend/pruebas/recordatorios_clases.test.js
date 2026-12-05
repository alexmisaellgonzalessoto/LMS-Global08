const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { registrarRecordatorioClase } = require("../src/recordatorios_clases");

test("Los recordatorios de clases proximas respetan horario, participantes e institucion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
  const usuarios = {};
  for (const [nombre, rol, inscrito, activo] of [["docente", "docentes", true, true], ["alumno", "estudiantes", true, true], ["inactivo", "estudiantes", true, false], ["sinRol", null, true, true], ["sinInscripcion", "estudiantes", false, true], ["rolDistinto", "docentes", true, true]]) {
    const id = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre, activo) VALUES ($1, gen_random_uuid(), $2, $2, $3) RETURNING id", [institucion, `${nombre}@prueba.invalid`, activo])).rows[0].id;
    usuarios[nombre] = id;
    if (rol) await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, id, rol]);
    if (inscrito) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucion, curso, id, nombre === "docente" ? "docentes" : "estudiantes"]);
  }
  const clases = {};
  for (const [nombre, minutos] of [["proxima", 5], ["lejana", 30], ["pasada", -30], ["fallida", 8]]) clases[nombre] = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, $3, clock_timestamp() + $4::int * interval '1 minute', clock_timestamp() + ($4::int + 60) * interval '1 minute') RETURNING id", [institucion, curso, nombre, minutos])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const avisos = async () => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    return (await datos.query("SELECT id, evento_id, destinatario_id, mensaje, leida_en FROM notificaciones ORDER BY id")).rows;
  };

  await t.test("Avisa solo a estudiantes y docentes activos con inscripcion y rol coincidentes", async () => {
    assert.deepEqual(await registrarRecordatorioClase(pool, institucion, clases.proxima), { creadas: 2 });
    const registros = await avisos();
    assert.deepEqual(registros.map(fila => fila.destinatario_id).sort(), [usuarios.alumno, usuarios.docente].sort());
    assert.equal(new Set(registros.map(fila => fila.evento_id)).size, 1);
    assert.ok(registros.every(fila => fila.mensaje.includes("proxima") && fila.mensaje.includes("Matematica")));
  });

  await t.test("Repetir el recordatorio conserva los avisos y las lecturas existentes", async () => {
    const aviso = (await avisos())[0];
    await datos.query("UPDATE notificaciones SET leida_en = clock_timestamp() WHERE id = $1", [aviso.id]);
    const antes = await avisos();
    assert.deepEqual(await registrarRecordatorioClase(pool, institucion, clases.proxima), { creadas: 0 });
    assert.deepEqual(await avisos(), antes);
  });

  await t.test("No avisa sobre clases pasadas, lejanas o de otra institucion", async () => {
    for (const clase of [clases.pasada, clases.lejana, "00000000-0000-4000-8000-000000000099"]) assert.equal(await registrarRecordatorioClase(pool, institucion, clase), null);
    assert.equal(await registrarRecordatorioClase(pool, otraInstitucion, clases.proxima), null);
    assert.equal((await avisos()).length, 2);
  });

  await t.test("Un nuevo horario permite otro recordatorio sin alterar el anterior", async () => {
    const antes = await avisos();
    await datos.query("UPDATE clases SET inicio = clock_timestamp() + interval '10 minutes', fin = clock_timestamp() + interval '70 minutes' WHERE id = $1", [clases.proxima]);
    assert.deepEqual(await registrarRecordatorioClase(pool, institucion, clases.proxima), { creadas: 2 });
    const despues = await avisos();
    assert.equal(despues.length, 4);
    assert.ok(antes.every(aviso => despues.some(fila => fila.id === aviso.id && String(fila.leida_en) === String(aviso.leida_en))));
    assert.deepEqual(await registrarRecordatorioClase(pool, institucion, clases.proxima), { creadas: 0 });
  });

  await t.test("Si falla la escritura se revierte tambien el registro del recordatorio", async () => {
    const fallido = { connect: async () => ({ query: async (sql, parametros) => { if (sql.includes("INSERT INTO notificaciones")) throw new Error("Fallo de escritura"); return datos.query(sql, parametros); }, release: () => {} }) };
    await assert.rejects(registrarRecordatorioClase(fallido, institucion, clases.fallida), /Fallo de escritura/);
    await avisos();
    assert.equal((await datos.query("SELECT id FROM recordatorios_clases WHERE clase_id = $1", [clases.fallida])).rows.length, 0);
    assert.deepEqual(await registrarRecordatorioClase(pool, institucion, clases.fallida), { creadas: 2 });
  });

  await t.test("Bloquea cursos e instituciones inactivos y valida los identificadores", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal(await registrarRecordatorioClase(pool, institucion, clases.proxima), null);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal(await registrarRecordatorioClase(pool, institucion, clases.proxima), null);
    let conexiones = 0;
    const sinConexion = { connect: async () => { conexiones++; throw new Error("No debe conectar"); } };
    await assert.rejects(registrarRecordatorioClase(sinConexion, institucion, "invalido"), /clase/);
    await assert.rejects(registrarRecordatorioClase(sinConexion, "invalido", clases.proxima), /institucion/);
    assert.equal(conexiones, 0);
  });
});
