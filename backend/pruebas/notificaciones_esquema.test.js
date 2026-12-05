const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Las notificaciones conservan destinatario, evento y aislamiento institucional", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const registros = [];
  const evento = "00000000-0000-4000-8000-000000000001";
  for (const codigo of ["A", "B"]) {
    const institucion = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ($1, $1) RETURNING id", [codigo])).rows[0].id;
    const usuarios = [];
    for (const nombre of ["alumno", "docente"]) usuarios.push((await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id", [institucion, `${nombre}@prueba.invalid`])).rows[0].id);
    const notificacion = (await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, $3, 'Nueva tarea', 'Se publico una tarea del curso.') RETURNING id, leida_en", [institucion, usuarios[0], evento])).rows[0];
    assert.equal(notificacion.leida_en, null);
    registros.push({ institucion, usuarios, notificacion: notificacion.id });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no muestra avisos y cada institucion consulta solo los propios", async () => {
    assert.equal((await datos.query("SELECT id FROM notificaciones")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      assert.deepEqual((await datos.query("SELECT id, destinatario_id FROM notificaciones")).rows, [{ id: registro.notificacion, destinatario_id: registro.usuarios[0] }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [a.institucion]);
  });

  await t.test("Un evento puede avisar a varios usuarios sin duplicar el aviso de cada uno", async () => {
    await assert.rejects(datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, $3, 'Repetida', 'Mismo evento')", [a.institucion, a.usuarios[0], evento]), error => error.code === "23505");
    const otro = await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, $3, 'Nueva tarea', 'Aviso al docente') RETURNING id", [a.institucion, a.usuarios[1], evento]);
    assert.equal(otro.rows.length, 1);
  });

  await t.test("Rechaza destinatarios ajenos y escrituras de otras instituciones", async () => {
    await assert.rejects(datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, gen_random_uuid(), 'Ajena', 'Aviso ajeno')", [a.institucion, b.usuarios[0]]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, gen_random_uuid(), 'Ajena', 'Aviso ajeno')", [b.institucion, b.usuarios[0]]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE notificaciones SET leida_en = clock_timestamp() WHERE id = $1 RETURNING id", [b.notificacion])).rows.length, 0);
  });

  await t.test("Valida el contenido y la fecha de lectura sin permitir cambiar el aviso", async () => {
    for (const [titulo, mensaje] of [[" ", "Mensaje"], ["Titulo", " "]]) await assert.rejects(datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje) VALUES ($1, $2, gen_random_uuid(), $3, $4)", [a.institucion, a.usuarios[0], titulo, mensaje]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE notificaciones SET leida_en = creada_en - interval '1 second' WHERE id = $1", [a.notificacion]), error => error.code === "23514");
    const leida = (await datos.query("UPDATE notificaciones SET leida_en = clock_timestamp() WHERE id = $1 RETURNING leida_en", [a.notificacion])).rows[0];
    assert.ok(leida.leida_en);
    for (const cambio of ["titulo = 'Alterado'", "mensaje = 'Alterado'", "destinatario_id = gen_random_uuid()", "evento_id = gen_random_uuid()", "creada_en = clock_timestamp()"]) await assert.rejects(datos.query(`UPDATE notificaciones SET ${cambio} WHERE id = $1`, [a.notificacion]), error => error.code === "42501");
  });

  await t.test("La aplicacion no puede borrar avisos ni quitar su aislamiento", async () => {
    await assert.rejects(datos.query("DELETE FROM notificaciones WHERE id = $1", [a.notificacion]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE notificaciones DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
  });
});
