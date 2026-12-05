const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Los flujos de video quedan vinculados a una sola sesion e institucion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const registros = [];
  for (const codigo of ["A", "B"]) {
    const institucion = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ($1, $1) RETURNING id", [codigo])).rows[0].id;
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const sesiones = [];
    for (const titulo of ["Clase uno", "Clase dos"]) {
      const clase = (await datos.query("INSERT INTO clases (institucion_id, curso_id, titulo, inicio, fin) VALUES ($1, $2, $3, now(), now() + interval '1 hour') RETURNING id", [institucion, curso, titulo])).rows[0].id;
      sesiones.push((await datos.query("INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id) VALUES ($1, $2, $3) RETURNING id", [institucion, clase, usuario])).rows[0].id);
    }
    const flujo = `arn:aws:kinesisvideo:us-east-2:123456789012:stream/prueba-${codigo}/1700000000000`;
    await datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [institucion, sesiones[0], flujo]);
    registros.push({ institucion, sesiones, flujo });
  }
  const [a, b] = registros;

  await t.test("Rechaza sesiones ajenas y la reutilizacion del flujo en otra sesion", async () => {
    await assert.rejects(datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [a.institucion, b.sesiones[1], a.flujo.replace('prueba-A', 'ajeno')]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [b.institucion, b.sesiones[1], a.flujo]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [a.institucion, a.sesiones[0], a.flujo.replace('prueba-A', 'duplicado')]), error => error.code === "23505");
  });

  await t.test("Acepta solo identificadores de flujos de Kinesis Video Streams en Ohio", async () => {
    for (const flujo of ["", "https://ejemplo.invalid/video", a.flujo.replace("us-east-2", "us-east-1"), a.flujo.replace(":stream/", ":channel/"), a.flujo.replace("123456789012", "123"), `${a.flujo}/extra`, `${a.flujo}\n`]) {
      await assert.rejects(datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [a.institucion, a.sesiones[1], flujo]), error => error.code === "23514");
    }
  });

  await datos.exec("SET ROLE lms_aplicacion");
  await t.test("Sin contexto no hay flujos y cada institucion consulta solo el suyo", async () => {
    assert.equal((await datos.query("SELECT flujo_arn FROM transmisiones_sesiones")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      assert.deepEqual((await datos.query("SELECT sesion_id, flujo_arn FROM transmisiones_sesiones")).rows, [{ sesion_id: registro.sesiones[0], flujo_arn: registro.flujo }]);
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [a.institucion]);
  });

  await t.test("La aplicacion no puede asignar, sustituir ni borrar flujos", async () => {
    await assert.rejects(datos.query("INSERT INTO transmisiones_sesiones (institucion_id, sesion_id, flujo_arn) VALUES ($1, $2, $3)", [a.institucion, a.sesiones[1], a.flujo.replace('prueba-A', 'nuevo')]), error => error.code === "42501");
    await assert.rejects(datos.query("UPDATE transmisiones_sesiones SET flujo_arn = $1 WHERE sesion_id = $2", [b.flujo, a.sesiones[0]]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM transmisiones_sesiones WHERE sesion_id = $1", [a.sesiones[0]]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE transmisiones_sesiones DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
  });
});
