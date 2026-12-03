const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Las calificaciones mantienen la entrega y el revisor dentro de su institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "004_tareas_entregas.sql", "005_calificaciones_entregas.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const registros = [];
  for (const institucion of [institucionA, institucionB]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'usuario@prueba.invalid', 'Usuario') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Tarea', now()) RETURNING id", [institucion, curso, usuario])).rows[0].id;
    const entrega = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta') RETURNING id", [institucion, tarea, usuario])).rows[0].id;
    await datos.query("INSERT INTO calificaciones_entregas (institucion_id, entrega_id, calificador_id, porcentaje, retroalimentacion) VALUES ($1, $2, $3, 85.5, 'Buen trabajo')", [institucion, entrega, usuario]);
    registros.push({ usuario, entrega });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no muestra calificaciones y cada institucion consulta las propias", async () => {
    assert.equal((await datos.query("SELECT * FROM calificaciones_entregas")).rows.length, 0);
    for (const [institucion, entrega] of [[institucionA, a.entrega], [institucionB, b.entrega]]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      assert.deepEqual((await datos.query("SELECT entrega_id FROM calificaciones_entregas")).rows, [{ entrega_id: entrega }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("No permite referencias a entregas o revisores de otra institucion", async () => {
    await assert.rejects(datos.query("UPDATE calificaciones_entregas SET calificador_id = $1 WHERE entrega_id = $2", [b.usuario, a.entrega]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE calificaciones_entregas SET entrega_id = $1 WHERE entrega_id = $2", [b.entrega, a.entrega]), error => error.code === "23503");
    assert.equal((await datos.query("UPDATE calificaciones_entregas SET porcentaje = 0 WHERE entrega_id = $1 RETURNING entrega_id", [b.entrega])).rows.length, 0);
  });

  await t.test("Admite los extremos y rechaza porcentajes fuera del rango", async () => {
    for (const porcentaje of [0, 100, 75.25]) {
      await datos.query("UPDATE calificaciones_entregas SET porcentaje = $1 WHERE entrega_id = $2", [porcentaje, a.entrega]);
      assert.equal(Number((await datos.query("SELECT porcentaje FROM calificaciones_entregas WHERE entrega_id = $1", [a.entrega])).rows[0].porcentaje), porcentaje);
    }
    for (const porcentaje of [-1, 100.01, "NaN"]) {
      await assert.rejects(datos.query("UPDATE calificaciones_entregas SET porcentaje = $1 WHERE entrega_id = $2", [porcentaje, a.entrega]), error => error.code === "23514");
    }
    await assert.rejects(datos.query("UPDATE calificaciones_entregas SET porcentaje = NULL WHERE entrega_id = $1", [a.entrega]), error => error.code === "23502");
  });

  await t.test("Evita duplicados y limita el tamano de la retroalimentacion", async () => {
    await assert.rejects(datos.query("INSERT INTO calificaciones_entregas (institucion_id, entrega_id, calificador_id, porcentaje) VALUES ($1, $2, $3, 90)", [institucionA, a.entrega, a.usuario]), error => error.code === "23505");
    await assert.rejects(datos.query("UPDATE calificaciones_entregas SET retroalimentacion = $1 WHERE entrega_id = $2", ["x".repeat(4001), a.entrega]), error => error.code === "22001");
  });

  await t.test("Protege la calificacion frente al borrado y conserva su entrega asociada", async () => {
    await assert.rejects(datos.query("DELETE FROM calificaciones_entregas WHERE entrega_id = $1", [a.entrega]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM entregas WHERE id = $1", [a.entrega]), error => error.code === "23503");
    assert.equal((await datos.query("SELECT entrega_id FROM calificaciones_entregas WHERE entrega_id = $1", [a.entrega])).rows.length, 1);
  });
});
