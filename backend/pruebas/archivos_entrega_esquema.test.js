const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Los adjuntos pertenecen al autor de la entrega y mantienen el aislamiento institucional", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) {
    await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  const archivoId = "00000000-0000-4000-8000-000000000003";
  const registros = [];
  for (const [indice, institucion] of [institucionA, institucionB].entries()) {
    await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, $2, 'Institucion')", [institucion, `I${indice}`]);
    const usuarios = [];
    for (const nombre of ["alumno", "otro"]) {
      usuarios.push((await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id", [institucion, `${nombre}@prueba.invalid`])).rows[0].id);
    }
    const [usuario, otroUsuario] = usuarios;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite) VALUES ($1, $2, $3, 'Tarea', clock_timestamp() + interval '1 day') RETURNING id", [institucion, curso, usuario])).rows[0].id;
    const entrega = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta') RETURNING id", [institucion, tarea, usuario])).rows[0].id;
    const otraEntrega = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Otra respuesta') RETURNING id", [institucion, tarea, otroUsuario])).rows[0].id;
    const archivo = (await datos.query("INSERT INTO archivos_entrega (institucion_id, id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, $4, 'Respuesta.pdf', 'application/pdf', 1024) RETURNING *", [institucion, archivoId, entrega, usuario])).rows[0];
    assert.equal(archivo.estado, "pendiente");
    assert.equal(archivo.disponible_en, null);
    assert.equal(archivo.clave_objeto, `instituciones/${institucion}/entregas/${entrega}/archivos/${archivoId}`);
    registros.push({ institucion, usuario, otroUsuario, entrega, otraEntrega, archivo });
  }
  const [a, b] = registros;
  assert.notEqual(a.archivo.clave_objeto, b.archivo.clave_objeto);
  await datos.exec("SET ROLE lms_aplicacion");

  await t.test("Sin contexto no hay adjuntos y cada institucion consulta solo los propios", async () => {
    assert.equal((await datos.query("SELECT id FROM archivos_entrega")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      assert.deepEqual((await datos.query("SELECT institucion_id, entrega_id, usuario_id FROM archivos_entrega")).rows, [{ institucion_id: registro.institucion, entrega_id: registro.entrega, usuario_id: registro.usuario }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucionA]);
  });

  await t.test("No permite atribuir el adjunto a otro estudiante de la misma institucion", async () => {
    await assert.rejects(datos.query("UPDATE archivos_entrega SET usuario_id = $1 WHERE id = $2", [a.otroUsuario, archivoId]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE archivos_entrega SET entrega_id = $1 WHERE id = $2", [a.otraEntrega, archivoId]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Ajeno.pdf', 'application/pdf', 10)", [institucionA, a.entrega, a.otroUsuario]), error => error.code === "23503");
  });

  await t.test("Rechaza referencias y escrituras de otras instituciones", async () => {
    await assert.rejects(datos.query("UPDATE archivos_entrega SET entrega_id = $1, usuario_id = $2 WHERE id = $3", [b.entrega, b.usuario, archivoId]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Ajeno.pdf', 'application/pdf', 10)", [institucionB, b.entrega, b.usuario]), error => error.code === "42501");
    assert.equal((await datos.query("UPDATE archivos_entrega SET nombre_original = 'Alterado.pdf' WHERE institucion_id = $1 RETURNING id", [institucionB])).rows.length, 0);
  });

  await t.test("Genera la clave y valida los metadatos y la confirmacion", async () => {
    await assert.rejects(datos.query("UPDATE archivos_entrega SET clave_objeto = 'otra/clave' WHERE id = $1", [archivoId]), error => error.code === "428C9");
    for (const tamano of [0, -1]) await assert.rejects(datos.query("UPDATE archivos_entrega SET tamano_bytes = $1 WHERE id = $2", [tamano, archivoId]), error => error.code === "23514");
    for (const campo of ["nombre_original", "tipo_contenido"]) await assert.rejects(datos.query(`UPDATE archivos_entrega SET ${campo} = ' ' WHERE id = $1`, [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_entrega SET estado = 'otro' WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_entrega SET estado = 'disponible' WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_entrega SET disponible_en = clock_timestamp() WHERE id = $1", [archivoId]), error => error.code === "23514");
    await assert.rejects(datos.query("UPDATE archivos_entrega SET estado = 'disponible', disponible_en = creado_en - interval '1 second' WHERE id = $1", [archivoId]), error => error.code === "23514");
    assert.equal((await datos.query("UPDATE archivos_entrega SET estado = 'disponible', disponible_en = clock_timestamp() WHERE id = $1 RETURNING estado", [archivoId])).rows[0].estado, "disponible");
  });

  await t.test("Conserva la entrega referenciada y limita los permisos del rol de aplicacion", async () => {
    await assert.rejects(datos.query("DELETE FROM entregas WHERE id = $1", [a.entrega]), error => error.code === "23503");
    await assert.rejects(datos.query("DELETE FROM archivos_entrega WHERE id = $1", [archivoId]), error => error.code === "42501");
    await assert.rejects(datos.exec("DROP TABLE archivos_entrega"), error => error.code === "42501");
  });
});
