const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { procesarAdjuntoCargado } = require("../src/procesar_adjunto_cargado");

test("Valida el adjunto antes de abrir conexiones", async () => {
  const pool = { connect: () => { throw new Error("No debe conectar"); } };
  for (const carga of [null, {}, { tipo_recurso: "cursos" }]) {
    await assert.rejects(procesarAdjuntoCargado(pool, carga, async () => true), /datos del adjunto/);
  }
});

test("Confirma adjuntos bajo aislamiento institucional y conserva los pendientes ante fallos", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) {
    await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  }
  const institucion = "00000000-0000-4000-8000-000000000001";
  const otra = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucion, otra]);
  const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'C', 'Curso') RETURNING id", [institucion])).rows[0].id;
  const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) VALUES ($1, $2, $3, 'Tarea', now() + interval '1 day', true) RETURNING id", [institucion, curso, usuario])).rows[0].id;
  const entrega = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Entrega de prueba') RETURNING id", [institucion, tarea, usuario])).rows[0].id;
  const adjunto = (await datos.query("INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Adjunto.pdf', 'application/pdf', 2048) RETURNING id, clave_objeto", [institucion, entrega, usuario])).rows[0];
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const carga = { tipo_recurso: "entregas", institucion_id: institucion, recurso_id: entrega, archivo_id: adjunto.id, clave_objeto: adjunto.clave_objeto, tamano_bytes: 2048 };
  let comprobaciones = 0;
  const comprobar = async archivo => {
    comprobaciones++;
    assert.equal(archivo.clave_objeto, adjunto.clave_objeto);
    assert.equal(archivo.tipo_contenido, "application/pdf");
    assert.equal(archivo.tamano_bytes, "2048");
    return true;
  };

  await t.test("Ignora rutas de otra institucion sin consultar S3", async () => {
    assert.deepEqual(await procesarAdjuntoCargado(pool, { ...carga, institucion_id: otra, clave_objeto: adjunto.clave_objeto.replace(institucion, otra) }, comprobar), { estado: "ignorado" });
    assert.equal(comprobaciones, 0);
  });
  await t.test("Un tamano incorrecto o un fallo de S3 dejan pendiente el adjunto", async () => {
    await assert.rejects(procesarAdjuntoCargado(pool, { ...carga, tamano_bytes: 1 }, comprobar), /tamano/);
    const fallo = new Error("S3 no disponible");
    await assert.rejects(procesarAdjuntoCargado(pool, carga, async () => { throw fallo; }), error => error === fallo);
    await assert.rejects(procesarAdjuntoCargado(pool, carga, async () => false), /No se confirmo/);
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    assert.equal((await datos.query("SELECT estado FROM archivos_entrega WHERE id = $1", [adjunto.id])).rows[0].estado, "pendiente");
    assert.equal(comprobaciones, 0);
  });
  await t.test("Confirma una sola vez y conserva la fecha cuando se repite el evento", async () => {
    assert.deepEqual(await procesarAdjuntoCargado(pool, carga, comprobar), { estado: "disponible" });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    const fecha = (await datos.query("SELECT disponible_en::text AS fecha FROM archivos_entrega WHERE id = $1", [adjunto.id])).rows[0].fecha;
    assert.deepEqual(await procesarAdjuntoCargado(pool, carga, comprobar), { estado: "ya_disponible" });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    assert.equal((await datos.query("SELECT disponible_en::text AS fecha FROM archivos_entrega WHERE id = $1", [adjunto.id])).rows[0].fecha, fecha);
    assert.equal(comprobaciones, 1);
  });
  await t.test("Ignora usuarios inactivos y tareas que dejaron de estar publicadas", async () => {
    for (const sql of ["UPDATE usuarios SET activo = false", "UPDATE tareas SET publicada = false"]) {
      await datos.exec("RESET ROLE");
      await datos.exec(sql);
      await datos.exec("SET ROLE lms_aplicacion");
      assert.deepEqual(await procesarAdjuntoCargado(pool, carga, comprobar), { estado: "ignorado" });
      await datos.exec("RESET ROLE");
      await datos.exec("UPDATE usuarios SET activo = true; UPDATE tareas SET publicada = true");
      await datos.exec("SET ROLE lms_aplicacion");
    }
    assert.equal(comprobaciones, 1);
  });
  await t.test("Ignora cursos inactivos", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE cursos SET activo = false WHERE id = $1", [curso]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual(await procesarAdjuntoCargado(pool, carga, comprobar), { estado: "ignorado" });
    assert.equal(comprobaciones, 1);
  });
});
