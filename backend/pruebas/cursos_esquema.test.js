const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("El esquema de cursos y clases mantiene las relaciones dentro de cada institucion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const registros = [];
  for (const institucion of [institucionA, institucionB]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'alumno@prueba.invalid', 'Alumno') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT-01', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucion, curso, usuario]);
    await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Primera clase', '2026-12-10T15:00:00Z', '2026-12-10T16:00:00Z')", [institucion, curso]);
    registros.push({ usuario, curso });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no se ven cursos, participantes ni clases", async () => {
    for (const tabla of ["cursos", "cursos_participantes", "clases"]) {
      assert.equal((await datos.query(`SELECT * FROM ${tabla}`)).rows.length, 0);
    }
  });

  await t.test("Cada institucion ve solamente sus registros", async () => {
    for (const institucion of [institucionA, institucionB]) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
      for (const tabla of ["cursos", "cursos_participantes", "clases"]) {
        assert.deepEqual((await datos.query(`SELECT institucion_id FROM ${tabla}`)).rows, [{ institucion_id: institucion }]);
      }
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("Impide vincular usuarios y cursos de instituciones diferentes", async () => {
    await assert.rejects(datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, a.curso, b.usuario]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, b.curso, a.usuario]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase ajena', now(), now() + interval '1 hour')", [institucionA, b.curso]), error => error.code === "23503");
  });

  await t.test("Rechaza escrituras y modificaciones sobre otra institucion", async () => {
    await assert.rejects(datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'OTRO', 'Otro curso')", [institucionB]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE cursos SET nombre = 'Alterado' WHERE id = $1 RETURNING id", [b.curso])).rows.length, 0);
    assert.equal((await datos.query("DELETE FROM clases WHERE institucion_id = $1 RETURNING id", [institucionB])).rows.length, 0);
  });

  await t.test("Valida horarios, nombres y roles de los participantes", async () => {
    for (const fin of ["2026-12-10T15:00:00Z", "2026-12-10T14:00:00Z"]) {
      await assert.rejects(datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, 'Clase', '2026-12-10T15:00:00Z', $3)", [institucionA, a.curso, fin]), error => error.code === "23514");
    }
    await assert.rejects(datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'OTRO', ' ')", [institucionA]), error => error.code === "23514");
    await assert.rejects(datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'administradores')", [institucionA, a.curso, a.usuario]), error => error.code === "23514");
  });

  await t.test("No duplica codigos en una institucion ni inscripciones del mismo usuario", async () => {
    await assert.rejects(datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT-01', 'Duplicado')", [institucionA]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, a.curso, a.usuario]), error => error.code === "23505");
  });
});
