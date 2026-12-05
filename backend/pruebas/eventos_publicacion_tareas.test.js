const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { publicarTarea } = require("../src/tareas");

test("Publicar una tarea guarda un unico evento pendiente dentro de la misma transaccion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const docente = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id, cognito_sub", [institucion])).rows[0];
  await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucion, docente.id]);
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
  await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucion, curso, docente.id]);
  const tareas = {};
  for (const [nombre, publicada, vencida] of [["primera", false, false], ["fallida", false, false], ["vencida", false, true], ["historica", true, false]]) tareas[nombre] = (await datos.query(`INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, publicada, fecha_limite) VALUES ($1, $2, $3, $4, $5, clock_timestamp() ${vencida ? "-" : "+"} interval '1 day') RETURNING id`, [institucion, curso, docente.id, nombre, publicada])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const publicar = id => publicarTarea(pool, institucion, docente.cognito_sub, curso, id, { publicada: true });
  const eventos = async () => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    return (await datos.query("SELECT id, tarea_id, creado_en, enviado_en FROM eventos_tareas_publicadas ORDER BY tarea_id")).rows;
  };

  await t.test("Publicacion y evento quedan guardados juntos sin cambiar la respuesta existente", async () => {
    assert.equal((await publicar(tareas.primera)).publicada, true);
    const registros = await eventos();
    assert.equal(registros.length, 1);
    assert.equal(registros[0].tarea_id, tareas.primera);
    assert.equal(registros[0].enviado_en, null);
    assert.ok(registros[0].id);
  });

  await t.test("Repetir la publicacion conserva el evento original", async () => {
    const antes = await eventos();
    await publicar(tareas.primera);
    assert.deepEqual(await eventos(), antes);
    await publicar(tareas.historica);
    assert.deepEqual(await eventos(), antes);
  });

  await t.test("Si falla el evento se revierte la publicacion y un reintento funciona", async () => {
    let liberado = false;
    const fallido = { connect: async () => ({ query: async (sql, parametros) => { if (sql.includes("INSERT INTO eventos_tareas_publicadas")) throw new Error("Fallo al guardar evento"); return datos.query(sql, parametros); }, release: () => { liberado = true; } }) };
    await assert.rejects(publicarTarea(fallido, institucion, docente.cognito_sub, curso, tareas.fallida, { publicada: true }), /Fallo al guardar evento/);
    assert.equal(liberado, true);
    await eventos();
    assert.equal((await datos.query("SELECT publicada FROM tareas WHERE id = $1", [tareas.fallida])).rows[0].publicada, false);
    assert.equal((await eventos()).length, 1);
    await publicar(tareas.fallida);
    assert.equal((await eventos()).length, 2);
  });

  await t.test("Los errores de permisos, referencias y fecha no generan eventos", async () => {
    await assert.rejects(publicar(tareas.vencida), error => error.estado === 409);
    assert.equal(await publicarTarea(pool, otraInstitucion, docente.cognito_sub, curso, tareas.primera, { publicada: true }).catch(error => error.estado), 403);
    assert.equal(await publicar("00000000-0000-4000-8000-000000000099"), null);
    assert.equal((await eventos()).length, 2);
  });

  await t.test("El evento mantiene el aislamiento y solo permite registrar su envio", async () => {
    await datos.query("SELECT set_config('app.institucion_id', '', false)");
    assert.equal((await datos.query("SELECT id FROM eventos_tareas_publicadas")).rows.length, 0);
    const registros = await eventos();
    const id = registros[0].id;
    await assert.rejects(datos.query("INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id) VALUES ($1, $2)", [otraInstitucion, tareas.primera]), error => error.code === "42501");
    await assert.rejects(datos.query("INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id) VALUES ($1, $2)", [institucion, tareas.primera]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id) VALUES ($1, gen_random_uuid())", [institucion]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE eventos_tareas_publicadas SET enviado_en = creado_en - interval '1 second' WHERE id = $1", [id]), error => error.code === "23514");
    assert.ok((await datos.query("UPDATE eventos_tareas_publicadas SET enviado_en = clock_timestamp() WHERE id = $1 RETURNING enviado_en", [id])).rows[0].enviado_en);
    await assert.rejects(datos.query("UPDATE eventos_tareas_publicadas SET tarea_id = $1 WHERE id = $2", [tareas.vencida, id]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM eventos_tareas_publicadas WHERE id = $1", [id]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE eventos_tareas_publicadas DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [otraInstitucion]);
    assert.equal((await datos.query("SELECT id FROM eventos_tareas_publicadas")).rows.length, 0);
  });
});
