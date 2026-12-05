const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { registrarAvisosTareaPublicada } = require("../src/avisos_tareas");

test("Los eventos de tareas generan avisos solo para estudiantes vigentes del curso", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const usuarios = {};
  for (const [nombre, entidad, rol, activo] of [["docente", institucion, "docentes", true], ["alumno", institucion, "estudiantes", true], ["segundo", institucion, "estudiantes", true], ["inactivo", institucion, "estudiantes", false], ["sinRol", institucion, null, true], ["sinInscripcion", institucion, "estudiantes", true], ["rolDistinto", institucion, "docentes", true], ["ajeno", otraInstitucion, "estudiantes", true]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre, activo) VALUES ($1, gen_random_uuid(), $2, $2, $3) RETURNING id", [entidad, `${nombre}@prueba.invalid`, activo])).rows[0].id;
    if (rol) await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [entidad, usuarios[nombre], rol]);
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
  const cursoVacio = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'VACIO', 'Curso vacio') RETURNING id", [institucion])).rows[0].id;
  for (const nombre of ["docente", "alumno", "segundo", "inactivo", "sinRol", "rolDistinto"]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucion, curso, usuarios[nombre], nombre === "docente" ? "docentes" : "estudiantes"]);
  const tareas = {};
  for (const [nombre, publicada, idCurso] of [["publicada", true, curso], ["borrador", false, curso], ["vacia", true, cursoVacio]]) tareas[nombre] = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, publicada, fecha_limite) VALUES ($1, $2, $3, $4, $5, clock_timestamp() + interval '1 day') RETURNING id", [institucion, idCurso, usuarios.docente, nombre, publicada])).rows[0].id;
  const evento = { institucion_id: institucion, evento_id: "00000000-0000-4000-8000-000000000001", tarea_id: tareas.publicada };
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  await datos.exec("SET ROLE lms_aplicacion");
  const consultar = async () => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    return (await datos.query("SELECT id, destinatario_id, titulo, mensaje, creada_en, leida_en FROM notificaciones ORDER BY destinatario_id")).rows;
  };

  await t.test("Los destinatarios se resuelven desde los datos del curso", async () => {
    assert.deepEqual(await registrarAvisosTareaPublicada(pool, evento), { creadas: 2 });
    const avisos = await consultar();
    assert.deepEqual(avisos.map(fila => fila.destinatario_id).sort(), [usuarios.alumno, usuarios.segundo].sort());
    for (const aviso of avisos) {
      assert.equal(aviso.titulo, "Nueva tarea publicada");
      assert.equal(aviso.mensaje, "Se publico la tarea «publicada» en el curso «Matematica».");
      assert.equal(aviso.leida_en, null);
    }
  });

  await t.test("Reprocesar el evento conserva los avisos y su fecha de lectura", async () => {
    const aviso = (await consultar())[0];
    await datos.query("UPDATE notificaciones SET leida_en = clock_timestamp() WHERE id = $1", [aviso.id]);
    const antes = await consultar();
    assert.deepEqual(await registrarAvisosTareaPublicada(pool, evento), { creadas: 0 });
    assert.deepEqual(await consultar(), antes);
  });

  await t.test("Ignora borradores y referencias ajenas y admite cursos sin estudiantes", async () => {
    assert.equal(await registrarAvisosTareaPublicada(pool, { ...evento, tarea_id: tareas.borrador }), null);
    assert.equal(await registrarAvisosTareaPublicada(pool, { ...evento, institucion_id: otraInstitucion }), null);
    assert.equal(await registrarAvisosTareaPublicada(pool, { ...evento, tarea_id: "00000000-0000-4000-8000-000000000099" }), null);
    assert.deepEqual(await registrarAvisosTareaPublicada(pool, { ...evento, tarea_id: tareas.vacia }), { creadas: 0 });
    assert.equal((await consultar()).length, 2);
  });

  await t.test("No procesa cursos ni instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal(await registrarAvisosTareaPublicada(pool, evento), null);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal(await registrarAvisosTareaPublicada(pool, evento), null);
    await datos.exec("RESET ROLE; UPDATE instituciones SET activa = true; SET ROLE lms_aplicacion");
  });

  await t.test("Valida el evento sin aceptar contenido ni destinatarios suministrados", async () => {
    let conexiones = 0;
    const sinConexion = { connect: async () => { conexiones++; throw new Error("No debe abrir conexion"); } };
    for (const contenido of [null, [], {}, { ...evento, evento_id: "invalido" }, { ...evento, tarea_id: "invalido" }, { ...evento, institucion_id: "invalido" }, { ...evento, destinatario_id: usuarios.ajeno }, { ...evento, mensaje: "Mensaje elegido" }]) await assert.rejects(registrarAvisosTareaPublicada(sinConexion, contenido), /evento/);
    assert.equal(conexiones, 0);
  });

  await t.test("Un fallo de escritura revierte la operacion y permite reintentar", async () => {
    let liberado = false;
    const fallido = { connect: async () => ({ query: async (sql, parametros) => { if (sql.includes("INSERT INTO notificaciones")) throw new Error("Fallo de escritura"); return datos.query(sql, parametros); }, release: () => { liberado = true; } }) };
    const nuevo = { ...evento, evento_id: "00000000-0000-4000-8000-000000000002" };
    await assert.rejects(registrarAvisosTareaPublicada(fallido, nuevo), /Fallo de escritura/);
    assert.equal(liberado, true);
    assert.equal((await consultar()).length, 2);
    assert.deepEqual(await registrarAvisosTareaPublicada(pool, nuevo), { creadas: 2 });
  });
});
