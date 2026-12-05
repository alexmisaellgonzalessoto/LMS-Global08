const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearReceptorAvisosTareas } = require("../src/receptor_avisos_tareas");

const cuentaId = "123456789012";
const base = {
  version: "0", account: cuentaId, region: "us-east-2", source: "lms.tareas", "detail-type": "tarea_publicada",
  id: "00000000-0000-4000-8000-000000000099",
  detail: { institucion_id: "00000000-0000-4000-8000-000000000001", evento_id: "00000000-0000-4000-8000-000000000002", tarea_id: "00000000-0000-4000-8000-000000000003" }
};

test("Rechaza configuraciones y eventos incorrectos antes de abrir la base de datos", async () => {
  let conexiones = 0;
  const abrirPool = () => { conexiones++; throw new Error("No debe conectar"); };
  for (const cuenta of [null, "", "123", "123456789012\n"]) await assert.rejects(crearReceptorAvisosTareas({ cuentaId: cuenta, abrirPool }).recibir(base), /cuenta/);
  const receptor = crearReceptorAvisosTareas({ cuentaId, abrirPool });
  for (const evento of [null, [], {}, { ...base, version: "1" }, { ...base, account: "999999999999" }, { ...base, region: "us-east-1" }, { ...base, source: "otro.origen" }, { ...base, "detail-type": "otra_accion" }, { ...base, id: "invalido" }, { ...base, detail: JSON.stringify(base.detail) }, { ...base, detail: [] }, { ...base, detail: { ...base.detail, evento_id: "invalido" } }, { ...base, detail: { ...base.detail, tarea_id: "invalido" } }, { ...base, detail: { ...base.detail, institucion_id: "invalido" } }, { ...base, detail: { ...base.detail, destinatario_id: base.id } }]) await assert.rejects(receptor.recibir(evento), /evento recibido/);
  assert.equal(conexiones, 0);
});

test("El receptor procesa el detalle original y no duplica avisos aunque cambie el identificador de transporte", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const institucion = base.detail.institucion_id;
  const otraInstitucion = "00000000-0000-4000-8000-000000000010";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucion, otraInstitucion]);
  const usuarios = [];
  for (const nombre of ["docente", "alumno"]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id", [institucion, `${nombre}@prueba.invalid`])).rows[0].id;
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuario, nombre === "docente" ? "docentes" : "estudiantes"]);
    usuarios.push(usuario);
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
  await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucion, curso, usuarios[1]]);
  await datos.query("INSERT INTO tareas (institucion_id, id, curso_id, autor_id, titulo, publicada, fecha_limite) VALUES ($1, $2, $3, $4, 'Ejercicios', true, clock_timestamp() + interval '1 day')", [institucion, base.detail.tarea_id, curso, usuarios[0]]);
  await datos.exec("SET ROLE lms_aplicacion");
  let aperturas = 0;
  let cierres = 0;
  let fallo = false;
  const receptor = crearReceptorAvisosTareas({ cuentaId, abrirPool: () => {
    aperturas++;
    return { connect: async () => ({ query: async (sql, parametros) => { if (fallo && sql.includes("INSERT INTO notificaciones")) throw new Error("Escritura no disponible"); return datos.query(sql, parametros); }, release: () => {} }), end: async () => { cierres++; } };
  } });
  t.after(() => receptor.cerrar());

  await t.test("Genera el aviso una vez y conserva el identificador original del detalle", async () => {
    assert.deepEqual(await receptor.recibir(base), { creadas: 1 });
    assert.deepEqual(await receptor.recibir({ ...base, id: "00000000-0000-4000-8000-000000000098" }), { creadas: 0 });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    const avisos = (await datos.query("SELECT evento_id, destinatario_id FROM notificaciones")).rows;
    assert.deepEqual(avisos, [{ evento_id: base.detail.evento_id, destinatario_id: usuarios[1] }]);
    assert.equal(aperturas, 1);
  });

  await t.test("Un detalle con otra institucion no accede a la tarea original", async () => {
    assert.deepEqual(await receptor.recibir({ ...base, detail: { ...base.detail, institucion_id: otraInstitucion } }), { creadas: 0 });
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [otraInstitucion]);
    assert.equal((await datos.query("SELECT id FROM notificaciones")).rows.length, 0);
  });

  await t.test("Propaga los fallos para permitir un reintento sin perder el evento", async () => {
    const siguiente = { ...base, detail: { ...base.detail, evento_id: "00000000-0000-4000-8000-000000000004" } };
    fallo = true;
    await assert.rejects(receptor.recibir(siguiente), /Escritura no disponible/);
    fallo = false;
    assert.deepEqual(await receptor.recibir(siguiente), { creadas: 1 });
    assert.deepEqual(await receptor.recibir(siguiente), { creadas: 0 });
    assert.equal(cierres, 0);
  });
});
