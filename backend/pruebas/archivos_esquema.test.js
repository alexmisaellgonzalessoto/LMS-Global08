const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("El registro de archivos mantiene curso, autor y objetos separados por institucion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "008_archivos_curso.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  const archivoId = "00000000-0000-4000-8000-000000000003";
  const registros = [];
  for (const [indice, institucion] of [institucionA, institucionB].entries()) {
    await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, $2, 'Institucion')", [institucion, `I${indice}`]);
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const archivo = (await datos.query("INSERT INTO archivos_curso (institucion_id, id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, $4, 'Material.pdf', 'application/pdf', 1024) RETURNING *", [institucion, archivoId, curso, usuario])).rows[0];
    assert.equal(archivo.estado, "pendiente");
    assert.equal(archivo.disponible_en, null);
    assert.equal(archivo.clave_objeto, `instituciones/${institucion}/cursos/${curso}/archivos/${archivoId}`);
    registros.push({ institucion, curso, usuario, archivo });
  }
  const [a, b] = registros;
  assert.notEqual(a.archivo.clave_objeto, b.archivo.clave_objeto);
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no ve archivos y cada institucion consulta solo los propios", async () => {
    assert.equal((await datos.query("SELECT * FROM archivos_curso")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      const filas = (await datos.query("SELECT institucion_id, clave_objeto FROM archivos_curso")).rows;
      assert.deepEqual(filas, [{ institucion_id: registro.institucion, clave_objeto: registro.archivo.clave_objeto }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("Rechaza cursos y autores de otra institucion", async () => {
    await assert.rejects(datos.query("UPDATE archivos_curso SET curso_id = $1 WHERE id = $2", [b.curso, archivoId]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE archivos_curso SET autor_id = $1 WHERE id = $2", [b.usuario, archivoId]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Ajeno.pdf', 'application/pdf', 10)", [institucionB, b.curso, b.usuario]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE archivos_curso SET nombre_original = 'Alterado.pdf' WHERE institucion_id = $1 RETURNING id", [institucionB])).rows.length, 0);
  });

  await t.test("La clave del objeto se genera en la base y no puede reemplazarse", async () => {
    await assert.rejects(datos.query("UPDATE archivos_curso SET clave_objeto = $1 WHERE id = $2", [b.archivo.clave_objeto, archivoId]), error => error.code === "428C9");
    assert.equal((await datos.query("SELECT clave_objeto FROM archivos_curso WHERE id = $1", [archivoId])).rows[0].clave_objeto, a.archivo.clave_objeto);
  });

  await t.test("Exige metadatos validos y un estado coherente de carga", async () => {
    for (const tamano of [0, -1]) await assert.rejects(datos.query("UPDATE archivos_curso SET tamano_bytes = $1 WHERE id = $2", [tamano, archivoId]), error => error.code === "23514");
    for (const campo of ["nombre_original", "tipo_contenido"]) await assert.rejects(datos.query(`UPDATE archivos_curso SET ${campo} = ' ' WHERE id = $1`, [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_curso SET estado = 'otro' WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_curso SET estado = 'disponible' WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_curso SET disponible_en = clock_timestamp() WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_curso SET estado = 'disponible', disponible_en = creado_en - interval '1 second' WHERE id = $1", [archivoId]), error => error.code === "23514");
    const confirmado = (await datos.query("UPDATE archivos_curso SET estado = 'disponible', disponible_en = clock_timestamp() WHERE id = $1 RETURNING estado, disponible_en", [archivoId])).rows[0];
    assert.equal(confirmado.estado, "disponible");
    assert.ok(confirmado.disponible_en);
  });

  await t.test("El rol de aplicacion no puede borrar el registro ni eliminar la tabla", async () => {
    await assert.rejects(datos.query("DELETE FROM archivos_curso WHERE id = $1", [archivoId]), error => error.code === "42501");
    await assert.rejects(datos.exec("DROP TABLE archivos_curso"), error => error.code === "42501");
  });
});
