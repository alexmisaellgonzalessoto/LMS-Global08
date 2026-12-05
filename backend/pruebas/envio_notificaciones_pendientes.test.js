const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { enviarNotificacionesPendientes } = require("../src/envio_notificaciones_pendientes");

test("El envio de avisos usa el canal de su destinatario y conserva pendientes y lecturas", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const [institucion, otraInstitucion] = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ('A', 'Institucion A'), ('B', 'Institucion B') RETURNING id")).rows.map(fila => fila.id);
  const usuarios = {};
  const avisos = {};
  for (const [nombre, entidad, activo, conRol, canal, habilitado] of [["alumno", institucion, true, true, true, true], ["docente", institucion, true, true, true, true], ["sinCanal", institucion, true, true, false, true], ["deshabilitado", institucion, true, true, true, false], ["inactivo", institucion, false, true, true, true], ["sinRol", institucion, true, false, true, true], ["ajeno", otraInstitucion, true, true, true, true]]) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre, activo) VALUES ($1, gen_random_uuid(), $2, $2, $3) RETURNING id", [entidad, `${nombre}@prueba.invalid`, activo])).rows[0].id;
    const tema = `arn:aws:sns:us-east-2:123456789012:prueba-${nombre}`;
    usuarios[nombre] = { id: usuario, tema };
    if (conRol) await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'estudiantes')", [entidad, usuario]);
    if (canal) await datos.query("INSERT INTO canales_notificaciones (institucion_id, usuario_id, tema_arn, habilitado) VALUES ($1, $2, $3, $4)", [entidad, usuario, tema, habilitado]);
    avisos[nombre] = (await datos.query("INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje, creada_en, leida_en) VALUES ($1, $2, gen_random_uuid(), 'Aviso', 'Contenido', '2026-12-01T15:00:00Z', '2026-12-01T16:00:00Z') RETURNING id", [entidad, usuario])).rows[0].id;
  }
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const llamadas = [];
  const publicador = { enviar: async (tema, aviso) => { llamadas.push({ tema, aviso }); return { notificacion_id: aviso.id, mensaje_id: `confirmado-${llamadas.length}` }; } };
  const consultar = async () => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    return (await datos.query("SELECT * FROM envios_notificaciones ORDER BY notificacion_id")).rows;
  };

  await t.test("Respeta el limite y obtiene el destino de la base de datos", async () => {
    assert.deepEqual(await enviarNotificacionesPendientes(pool, institucion, publicador, 1), { enviadas: 1 });
    assert.equal(llamadas.length, 1);
    const primera = llamadas[0];
    const usuario = Object.values(usuarios).find(fila => fila.id === primera.aviso.destinatario_id);
    assert.equal(primera.tema, usuario.tema);
    assert.equal(primera.aviso.institucion_id, institucion);
    assert.deepEqual(Object.keys(primera.aviso).sort(), ["destinatario_id", "id", "institucion_id", "mensaje", "titulo"]);
    const registro = (await consultar())[0];
    assert.equal(registro.notificacion_id, primera.aviso.id);
    assert.equal(registro.tema_arn, primera.tema);
    assert.ok(registro.enviado_en);
  });

  await t.test("Un fallo conserva los envios anteriores y el aviso fallido queda pendiente", async () => {
    await assert.rejects(enviarNotificacionesPendientes(pool, institucion, { enviar: async () => { throw new Error("SNS no disponible"); } }), /SNS no disponible/);
    assert.equal((await consultar()).length, 1);
    await assert.rejects(enviarNotificacionesPendientes(pool, institucion, { enviar: async () => ({ notificacion_id: "otro", mensaje_id: "confirmado" }) }), /no confirmo/);
    assert.equal((await consultar()).length, 1);
  });

  await t.test("Un fallo local despues de SNS permite reintentar con el mismo aviso", async () => {
    const fallido = { connect: async () => ({ query: async (sql, parametros) => { if (sql.includes("INSERT INTO envios_notificaciones")) throw new Error("Fallo al guardar envio"); return datos.query(sql, parametros); }, release: () => {} }) };
    await assert.rejects(enviarNotificacionesPendientes(fallido, institucion, publicador), /Fallo al guardar envio/);
    assert.equal((await consultar()).length, 1);
    const repetido = llamadas.at(-1).aviso.id;
    assert.deepEqual(await enviarNotificacionesPendientes(pool, institucion, publicador), { enviadas: 1 });
    assert.equal(llamadas.at(-1).aviso.id, repetido);
    const cantidad = llamadas.length;
    assert.deepEqual(await enviarNotificacionesPendientes(pool, institucion, publicador), { enviadas: 0 });
    assert.equal(llamadas.length, cantidad);
    assert.deepEqual((await consultar()).map(fila => fila.notificacion_id).sort(), [avisos.alumno, avisos.docente].sort());
    assert.ok((await datos.query("SELECT leida_en FROM notificaciones")).rows.every(fila => fila.leida_en.toISOString() === "2026-12-01T16:00:00.000Z"));
  });

  await t.test("La institucion inactiva no envia avisos aunque tenga canal habilitado", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE instituciones SET activa = false WHERE id = $1", [otraInstitucion]);
    await datos.exec("SET ROLE lms_aplicacion");
    const cantidad = llamadas.length;
    assert.deepEqual(await enviarNotificacionesPendientes(pool, otraInstitucion, publicador), { enviadas: 0 });
    assert.equal(llamadas.length, cantidad);
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [otraInstitucion]);
    assert.equal((await datos.query("SELECT notificacion_id FROM envios_notificaciones")).rows.length, 0);
  });

  await t.test("Los registros de envio mantienen el aislamiento y no pueden modificarse ni borrarse", async () => {
    const registro = (await consultar())[0];
    await assert.rejects(datos.query("INSERT INTO envios_notificaciones (institucion_id, notificacion_id, tema_arn, mensaje_id) VALUES ($1, $2, $3, 'confirmado')", [institucion, avisos.ajeno, usuarios.ajeno.tema]), error => error.code === "23503");
    await assert.rejects(datos.query("UPDATE envios_notificaciones SET mensaje_id = 'alterado' WHERE notificacion_id = $1", [registro.notificacion_id]), error => error.code === "42501");
    await assert.rejects(datos.query("DELETE FROM envios_notificaciones WHERE notificacion_id = $1", [registro.notificacion_id]), error => error.code === "42501");
    await assert.rejects(datos.exec("ALTER TABLE envios_notificaciones DISABLE ROW LEVEL SECURITY"), error => error.code === "42501");
  });

  await t.test("Rechaza configuraciones invalidas antes de conectar", async () => {
    let conexiones = 0;
    const sinConexion = { connect: async () => { conexiones++; throw new Error("No debe conectar"); } };
    for (const limite of [0, -1, 11, 1.5, "2", null]) await assert.rejects(enviarNotificacionesPendientes(sinConexion, institucion, publicador, limite), /limite/);
    await assert.rejects(enviarNotificacionesPendientes(sinConexion, institucion, {}), /publicador/);
    await assert.rejects(enviarNotificacionesPendientes(sinConexion, "invalido", publicador), /institucion/);
    assert.equal(conexiones, 0);
  });
});
