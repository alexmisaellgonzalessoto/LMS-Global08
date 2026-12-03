const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Los intentos mantienen respuestas dentro de su evaluacion e institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql", "006_evaluaciones_preguntas.sql", "007_intentos_respuestas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const registros = [];
  for (const [institucion, codigo] of [[institucionA, "A1"], [institucionA, "A2"], [institucionB, "B1"]]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id", [institucion, `${codigo}@prueba.invalid`])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, $2) RETURNING id", [institucion, codigo])).rows[0].id;
    const evaluacion = (await datos.query("INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, abre_en, cierra_en) VALUES ($1, $2, $3, 'Examen', now(), now() + interval '1 hour') RETURNING id", [institucion, curso, usuario])).rows[0].id;
    const pregunta = (await datos.query("INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje) VALUES ($1, $2, 'Pregunta', 1, 10) RETURNING id", [institucion, evaluacion])).rows[0].id;
    const opcion = (await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, 'Primera', 1, true) RETURNING id", [institucion, pregunta])).rows[0].id;
    const alternativa = (await datos.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden) VALUES ($1, $2, 'Segunda', 2) RETURNING id", [institucion, pregunta])).rows[0].id;
    const intento = (await datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id) VALUES ($1, $2, $3) RETURNING id", [institucion, evaluacion, usuario])).rows[0].id;
    await datos.query("INSERT INTO respuestas_evaluacion (institucion_id, intento_id, evaluacion_id, pregunta_id, opcion_id) VALUES ($1, $2, $3, $4, $5)", [institucion, intento, evaluacion, pregunta, opcion]);
    registros.push({ usuario, evaluacion, pregunta, opcion, alternativa, intento });
  }
  const [a, otra, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no hay datos y cada institucion consulta los propios", async () => {
    for (const tabla of ["intentos_evaluacion", "respuestas_evaluacion"]) {
      assert.equal((await datos.query(`SELECT * FROM ${tabla}`)).rows.length, 0);
    }
    for (const [institucion, cantidad] of [[institucionA, 2], [institucionB, 1]]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      for (const tabla of ["intentos_evaluacion", "respuestas_evaluacion"]) {
        const filas = (await datos.query(`SELECT institucion_id FROM ${tabla}`)).rows;
        assert.equal(filas.length, cantidad);
        assert.ok(filas.every(fila => fila.institucion_id === institucion));
      }
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("No mezcla preguntas, opciones o intentos de evaluaciones diferentes", async () => {
    await assert.rejects(datos.query("UPDATE respuestas_evaluacion SET pregunta_id = $1 WHERE intento_id = $2", [otra.pregunta, a.intento]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE respuestas_evaluacion SET opcion_id = $1 WHERE intento_id = $2", [otra.opcion, a.intento]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE respuestas_evaluacion SET evaluacion_id = $1, pregunta_id = $2, opcion_id = $3 WHERE intento_id = $4", [otra.evaluacion, otra.pregunta, otra.opcion, a.intento]), error => error.code === "23503");
  });

  await t.test("Impide referencias y escrituras entre instituciones", async () => {
    await assert.rejects(datos.query("UPDATE intentos_evaluacion SET usuario_id = $1 WHERE id = $2", [b.usuario, a.intento]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE respuestas_evaluacion SET opcion_id = $1 WHERE intento_id = $2", [b.opcion, a.intento]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id) VALUES ($1, $2, $3)", [institucionB, b.evaluacion, b.usuario]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE respuestas_evaluacion SET opcion_id = $1 WHERE intento_id = $2 RETURNING intento_id", [a.opcion, b.intento])).rows.length, 0);
  });

  await t.test("No duplica intentos por estudiante ni respuestas por pregunta", async () => {
    await assert.rejects(datos.query("INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id) VALUES ($1, $2, $3)", [institucionA, a.evaluacion, a.usuario]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO respuestas_evaluacion (institucion_id, intento_id, evaluacion_id, pregunta_id, opcion_id) VALUES ($1, $2, $3, $4, $5)", [institucionA, a.intento, a.evaluacion, a.pregunta, a.opcion]), error => error.code === "23505");
    await datos.query("UPDATE respuestas_evaluacion SET opcion_id = $1 WHERE intento_id = $2", [a.alternativa, a.intento]);
    assert.deepEqual((await datos.query("SELECT opcion_id FROM respuestas_evaluacion WHERE intento_id = $1", [a.intento])).rows, [{ opcion_id: a.alternativa }]);
  });

  await t.test("Valida cierre, porcentaje y coherencia del resultado", async () => {
    await assert.rejects(datos.query("UPDATE intentos_evaluacion SET porcentaje = 80 WHERE id = $1", [a.intento]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE intentos_evaluacion SET finalizado_en = iniciado_en WHERE id = $1", [a.intento]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE intentos_evaluacion SET finalizado_en = iniciado_en - interval '1 second', porcentaje = 80 WHERE id = $1", [a.intento]), error => error.code === "23514");
    for (const porcentaje of [-1, 100.01, "NaN"]) {
      await assert.rejects(datos.query("UPDATE intentos_evaluacion SET finalizado_en = iniciado_en, porcentaje = $1 WHERE id = $2", [porcentaje, a.intento]), error => error.code === "23514");
    }
    await datos.query("UPDATE intentos_evaluacion SET finalizado_en = iniciado_en, porcentaje = 100 WHERE id = $1", [a.intento]);
  });

  await t.test("El rol de la aplicacion no puede borrar intentos ni respuestas", async () => {
    await assert.rejects(datos.query("DELETE FROM respuestas_evaluacion WHERE intento_id = $1", [a.intento]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM intentos_evaluacion WHERE id = $1", [a.intento]), error => error.code === "42501");
  });
});
