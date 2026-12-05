const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Las sesiones en vivo conservan su clase y el aislamiento institucional", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) {
    await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  }
  const registros = [];
  for (const codigo of ["A", "B"]) {
    const institucion = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ($1, $1) RETURNING id", [codigo])).rows[0].id;
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const clase = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase', now(), now() + interval '1 hour') RETURNING id", [institucion, curso])).rows[0].id;
    const sesion = (await datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id) VALUES ($1, $2, $3) RETURNING id, estado", [institucion, clase, usuario])).rows[0];
    assert.equal(sesion.estado, "programada");
    registros.push({ institucion, usuario, clase, sesion: sesion.id });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no muestra sesiones y cada institucion ve las propias", async () => {
    assert.equal((await datos.query("SELECT id FROM sesiones_en_vivo")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      assert.deepEqual((await datos.query("SELECT id FROM sesiones_en_vivo")).rows, [{ id: registro.sesion }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [a.institucion]);
  });

  await t.test("Rechaza referencias ajenas, escrituras cruzadas y sesiones duplicadas", async () => {
    for (const [campo, valor] of [["clase_id", b.clase], ["docente_id", b.usuario]]) {
      await assert.rejects(datos.query(`UPDATE sesiones_en_vivo SET ${campo} = $1 WHERE id = $2`, [valor, a.sesion]), error => error.code === "23503");
    }
    await assert.rejects(datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id) VALUES ($1, $2, $3)", [a.institucion, a.clase, a.usuario]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id) VALUES ($1, $2, $3)", [b.institucion, b.clase, b.usuario]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE sesiones_en_vivo SET estado = 'programada' WHERE id = $1 RETURNING id", [b.sesion])).rows.length, 0);
  });

  await t.test("Valida estados y fechas antes de registrar el inicio y el cierre", async () => {
    for (const cambio of ["estado = 'otro'", "estado = 'en_curso'", "estado = 'finalizada'", "iniciada_en = clock_timestamp()", "estado = 'en_curso', iniciada_en = creada_en - interval '1 second'", "estado = 'finalizada', iniciada_en = creada_en + interval '1 second', finalizada_en = creada_en"]) {
      await assert.rejects(datos.query(`UPDATE sesiones_en_vivo SET ${cambio} WHERE id = $1`, [a.sesion]), error => error.code === "23514");
    }
    await datos.query("UPDATE sesiones_en_vivo SET estado = 'en_curso', iniciada_en = clock_timestamp() WHERE id = $1", [a.sesion]);
    await datos.query("UPDATE sesiones_en_vivo SET estado = 'finalizada', finalizada_en = clock_timestamp() WHERE id = $1", [a.sesion]);
    assert.equal((await datos.query("SELECT estado FROM sesiones_en_vivo WHERE id = $1", [a.sesion])).rows[0].estado, "finalizada");
  });

  await t.test("El rol de aplicacion no puede borrar sesiones ni quitar su aislamiento", async () => {
    await assert.rejects(datos.query("DELETE FROM sesiones_en_vivo WHERE id = $1", [a.sesion]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE sesiones_en_vivo DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
  });
});
