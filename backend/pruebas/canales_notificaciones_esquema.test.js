const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");

test("Los destinos de SNS quedan asociados a un usuario de una sola institucion", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const registros = [];
  for (const codigo of ["A", "B"]) {
    const institucion = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ($1, $1) RETURNING id", [codigo])).rows[0].id;
    const usuarios = [];
    for (const nombre of ["alumno", "docente"]) usuarios.push((await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id", [institucion, `${nombre}@prueba.invalid`])).rows[0].id);
    const tema = `arn:aws:sns:us-east-2:123456789012:prueba-${codigo}`;
    await datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [institucion, usuarios[0], tema]);
    registros.push({ institucion, usuarios, tema });
  }
  const [a, b] = registros;

  await t.test("Impide destinos compartidos y referencias a usuarios de otras instituciones", async () => {
    await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [a.institucion, a.usuarios[1], a.tema]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [b.institucion, b.usuarios[1], a.tema]), error => error.code === "23505");
    await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [a.institucion, b.usuarios[1], `${a.tema}-ajeno`]), error => error.code === "23503");
    await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [a.institucion, a.usuarios[0], `${a.tema}-otro`]), error => error.code === "23505");
  });

  await t.test("Valida identificadores de temas estandar de SNS en Ohio", async () => {
    for (const tema of ["", "https://ejemplo.invalid", a.tema.replace("us-east-2", "us-east-1"), a.tema.replace("123456789012", "123"), `${a.tema}.fifo`, `${a.tema}/otro`, `${a.tema}\n`, `arn:aws:sns:us-east-2:123456789012:${"x".repeat(257)}`]) await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [a.institucion, a.usuarios[1], tema]), error => error.code === "23514");
    const limite = `arn:aws:sns:us-east-2:123456789012:${"x".repeat(256)}`;
    await datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn, habilitado) VALUES ($1, $2, $3, false)", [a.institucion, a.usuarios[1], limite]);
  });

  await datos.exec("SET ROLE lms_aplicacion");
  await t.test("Sin contexto no muestra canales y cada institucion consulta los propios", async () => {
    assert.equal((await datos.query("SELECT usuario_id FROM canales_notificaciones")).rows.length, 0);
    for (const registro of registros) {
      await datos.query("SELECT set_config('app.institucion_id', $1, false)", [registro.institucion]);
      const canal = (await datos.query("SELECT institucion_id, usuario_id, tema_arn, habilitado FROM canales_notificaciones WHERE usuario_id = $1", [registro.usuarios[0]])).rows;
      assert.deepEqual(canal, [{ institucion_id: registro.institucion, usuario_id: registro.usuarios[0], tema_arn: registro.tema, habilitado: true }]);
      assert.ok((await datos.query("SELECT institucion_id FROM canales_notificaciones")).rows.every(fila => fila.institucion_id === registro.institucion));
    }
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [a.institucion]);
    assert.equal((await datos.query("SELECT habilitado FROM canales_notificaciones WHERE usuario_id = $1", [a.usuarios[1]])).rows[0].habilitado, false);
  });

  await t.test("La aplicacion no puede asignar, sustituir, habilitar ni borrar destinos", async () => {
    await assert.rejects(datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn) VALUES ($1, $2, $3)", [a.institucion, a.usuarios[1], `${a.tema}-nuevo`]), error => error.code === "42501");
    for (const cambio of ["tema_arn = 'arn:aws:sns:us-east-2:123456789012:otro'", "habilitado = false", "usuario_id = gen_random_uuid()", "institucion_id = gen_random_uuid()"]) await assert.rejects(datos.query(`UPDATE canales_notificaciones SET ${cambio} WHERE usuario_id = $1`, [a.usuarios[0]]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM canales_notificaciones WHERE usuario_id = $1", [a.usuarios[0]]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE canales_notificaciones DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
  });
});
