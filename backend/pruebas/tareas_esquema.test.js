const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Las tareas y entregas mantienen sus relaciones dentro de la institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const registros = [];
  for (const institucion of [institucionA, institucionB]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'usuario@prueba.invalid', 'Usuario') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Primera tarea', '2026-12-20T23:00:00Z') RETURNING id, publicada", [institucion, curso, usuario])).rows[0];
    assert.equal(tarea.publicada, false);
    await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta inicial')", [institucion, tarea.id, usuario]);
    registros.push({ usuario, curso, tarea: tarea.id });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no se ven tareas ni entregas", async () => {
    for (const tabla of ["tareas", "entregas"]) {
      assert.equal((await datos.query(`SELECT id FROM ${tabla}`)).rows.length, 0);
    }
  });

  await t.test("Cada institucion consulta solamente sus registros", async () => {
    for (const institucion of [institucionA, institucionB]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      for (const tabla of ["tareas", "entregas"]) {
        assert.deepEqual((await datos.query(`SELECT institucion_id FROM ${tabla}`)).rows, [{ institucion_id: institucion }]);
      }
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("Rechaza cursos, autores, tareas y usuarios de instituciones distintas", async () => {
    for (const [curso, autor] of [[b.curso, a.usuario], [a.curso, b.usuario]]) {
      await assert.rejects(datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Tarea cruzada', now())", [institucionA, curso, autor]), error => error.code === "23503");
    }
    for (const [tarea, usuario] of [[b.tarea, a.usuario], [a.tarea, b.usuario]]) {
      await assert.rejects(datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Entrega cruzada')", [institucionA, tarea, usuario]), error => error.code === "23503");
    }
  });

  await t.test("Impide escribir o modificar registros de otra institucion", async () => {
    await assert.rejects(datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Otra tarea', now())", [institucionB, b.curso, b.usuario]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE tareas SET titulo = 'Alterado' WHERE id = $1 RETURNING id", [b.tarea])).rows.length, 0);
    assert.equal((await datos.query("DELETE FROM entregas WHERE institucion_id = $1 RETURNING id", [institucionB])).rows.length, 0);
  });

  await t.test("Valida titulos, fecha limite, contenido y unicidad de entregas", async () => {
    await assert.rejects(datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, ' ', now())", [institucionA, a.curso, a.usuario]), error => error.code === "23514");
    await assert.rejects(datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Sin fecha', NULL)", [institucionA, a.curso, a.usuario]), error => error.code === "23502");
    await assert.rejects(datos.query("UPDATE entregas SET contenido = ' ' WHERE tarea_id = $1", [a.tarea]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE entregas SET contenido = $1 WHERE tarea_id = $2", ["x".repeat(20001), a.tarea]), error => error.code === "22001");
    await assert.rejects(datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Duplicada')", [institucionA, a.tarea, a.usuario]), error => error.code === "23505");
  });

  await t.test("No elimina una tarea con entregas asociadas", async () => {
    await assert.rejects(datos.query("DELETE FROM tareas WHERE id = $1", [a.tarea]), error => error.code === "23503");
    assert.equal((await datos.query("SELECT id FROM entregas WHERE tarea_id = $1", [a.tarea])).rows.length, 1);
  });
});
