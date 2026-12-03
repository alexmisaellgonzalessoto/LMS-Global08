const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Las evaluaciones y sus preguntas respetan la institucion y sus restricciones", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql", "006_evaluaciones_preguntas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const registros = [];
  for (const institucion of [institucionA, institucionB]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const evaluacion = (await datos.query("INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, abre_en, cierra_en) VALUES ($1, $2, $3, 'Examen', '2026-12-20T15:00:00Z', '2026-12-20T16:00:00Z') RETURNING id, publicada", [institucion, curso, usuario])).rows[0];
    assert.equal(evaluacion.publicada, false);
    const pregunta = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Cuanto es dos mas dos', 1, 10) RETURNING id", [institucion, evaluacion.id])).rows[0].id;
    await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Cuatro', 1, true), ($1, $2, 'Cinco', 2, false)", [institucion, pregunta]);
    registros.push({ usuario, curso, evaluacion: evaluacion.id, pregunta });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no hay datos y cada institucion consulta solo los propios", async () => {
    for (const tabla of ["evaluaciones", "preguntas_evaluacion", "opciones_pregunta"]) {
      assert.equal((await datos.query(`SELECT id FROM ${tabla}`)).rows.length, 0);
    }
    for (const institucion of [institucionA, institucionB]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      for (const tabla of ["evaluaciones", "preguntas_evaluacion", "opciones_pregunta"]) {
        assert.ok((await datos.query(`SELECT institucion_id FROM ${tabla}`)).rows.every(fila => fila.institucion_id === institucion));
      }
      assert.equal((await datos.query("SELECT id FROM evaluaciones")).rows.length, 1);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("No mezcla cursos, autores, evaluaciones o preguntas de instituciones distintas", async () => {
    await assert.rejects(datos.query("UPDATE evaluaciones SET curso_id = $1 WHERE id = $2", [b.curso, a.evaluacion]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE evaluaciones SET autor_id = $1 WHERE id = $2", [b.usuario, a.evaluacion]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE preguntas_evaluacion SET evaluacion_id = $1 WHERE id = $2", [b.evaluacion, a.pregunta]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE opciones_pregunta SET pregunta_id = $1 WHERE pregunta_id = $2", [b.pregunta, a.pregunta]), error => error.code === "23503");
  });

  await t.test("Rechaza escrituras y modificaciones sobre otra institucion", async () => {
    await assert.rejects(datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Ajena', 2, 10)", [institucionB, b.evaluacion]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE evaluaciones SET titulo = 'Alterada' WHERE id = $1 RETURNING id", [b.evaluacion])).rows.length, 0);
    assert.equal((await datos.query("DELETE FROM opciones_pregunta WHERE pregunta_id = $1 RETURNING id", [b.pregunta])).rows.length, 0);
  });

  await t.test("Valida horarios, textos, orden y puntaje positivo", async () => {
    await assert.rejects(datos.query("UPDATE evaluaciones SET cierra_en = abre_en WHERE id = $1", [a.evaluacion]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE preguntas_evaluacion SET enunciado = ' ' WHERE id = $1", [a.pregunta]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE preguntas_evaluacion SET orden = 0 WHERE id = $1", [a.pregunta]), error => error.code === "23514");
    for (const puntaje of [0, -1, "NaN"]) {
      await assert.rejects(datos.query("UPDATE preguntas_evaluacion SET puntaje = $1 WHERE id = $2", [puntaje, a.pregunta]), error => error.code === "23514");
    }
    await assert.rejects(datos.query("UPDATE opciones_pregunta SET texto = ' ' WHERE pregunta_id = $1", [a.pregunta]), error => error.code === "23514");
  });

  await t.test("No duplica posiciones dentro de una evaluacion o pregunta", async () => {
    await assert.rejects(datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Duplicada', 1, 10)", [institucionA, a.evaluacion]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden) VALUES ($1, $2, 'Duplicada', 1)", [institucionA, a.pregunta]), error => error.code === "23505");
  });

  await t.test("Solo admite una opcion correcta por pregunta de respuesta unica", async () => {
    await assert.rejects(datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Otra correcta', 3, true)", [institucionA, a.pregunta]), error => error.code === "23505");
    assert.equal((await datos.query("SELECT id FROM opciones_pregunta WHERE pregunta_id = $1 AND correcta", [a.pregunta])).rows.length, 1);
  });
});
