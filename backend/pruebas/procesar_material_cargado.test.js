const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { procesarMaterialCargado } = require("../src/procesar_material_cargado");

test("Valida el material antes de abrir conexiones", async () => {
  const pool = { connect: () => { throw new Error("No debe conectar"); } };
  for (const carga of [null, {}, { tipo_recurso: "entregas" }]) {
    await assert.rejects(procesarMaterialCargado(pool, carga, async () => true), /datos del material/);
  }
});

test("Confirma materiales bajo aislamiento institucional y conserva los pendientes ante fallos", async t => {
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
  const material = (await datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Material.pdf', 'application/pdf', 2048) RETURNING id, clave_objeto", [institucion, curso, usuario])).rows[0];
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const carga = { tipo_recurso: "cursos", institucion_id: institucion, recurso_id: curso, archivo_id: material.id, clave_objeto: material.clave_objeto, tamano_bytes: 2048 };
  let comprobaciones = 0;
  const comprobar = async archivo => {
    comprobaciones++;
    assert.equal(archivo.clave_objeto, material.clave_objeto);
    assert.equal(archivo.tipo_contenido, "application/pdf");
    assert.equal(archivo.tamano_bytes, "2048");
    return true;
  };

  await t.test("Ignora rutas de otra institucion sin consultar S3", async () => {
    assert.deepEqual(await procesarMaterialCargado(pool, { ...carga, institucion_id: otra, clave_objeto: material.clave_objeto.replace(institucion, otra) }, comprobar), { estado: "ignorado" });
    assert.equal(comprobaciones, 0);
  });
  await t.test("Un tamano incorrecto o un fallo de S3 dejan pendiente el material", async () => {
    await assert.rejects(procesarMaterialCargado(pool, { ...carga, tamano_bytes: 1 }, comprobar), /tamano/);
    const fallo = new Error("S3 no disponible");
    await assert.rejects(procesarMaterialCargado(pool, carga, async () => { throw fallo; }), error => error === fallo);
    await assert.rejects(procesarMaterialCargado(pool, carga, async () => false), /No se confirmo/);
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    assert.equal((await datos.query("SELECT estado FROM archivos_curso WHERE id = $1", [material.id])).rows[0].estado, "pendiente");
    assert.equal(comprobaciones, 0);
  });
  await t.test("Confirma una sola vez y conserva la fecha cuando se repite el evento", async () => {
    assert.deepEqual(await procesarMaterialCargado(pool, carga, comprobar), { estado: "disponible" });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    const fecha = (await datos.query("SELECT disponible_en::text AS fecha FROM archivos_curso WHERE id = $1", [material.id])).rows[0].fecha;
    assert.deepEqual(await procesarMaterialCargado(pool, carga, comprobar), { estado: "ya_disponible" });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    assert.equal((await datos.query("SELECT disponible_en::text AS fecha FROM archivos_curso WHERE id = $1", [material.id])).rows[0].fecha, fecha);
    assert.equal(comprobaciones, 1);
  });
  await t.test("Ignora cursos inactivos", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE cursos SET activo = false WHERE id = $1", [curso]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual(await procesarMaterialCargado(pool, carga, comprobar), { estado: "ignorado" });
    assert.equal(comprobaciones, 1);
  });
});
