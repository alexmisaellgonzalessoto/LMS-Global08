const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { enviarEventosTareasPendientes } = require("../src/envio_eventos_pendientes");

test("El envio pendiente conserva los eventos fallidos y el progreso ya confirmado", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const registros = [];
  for (const codigo of ["A", "B"]) {
    const institucion = (await datos.query("INSERT INTO instituciones (codigo, nombre) VALUES ($1, $1) RETURNING id", [codigo])).rows[0].id;
    const docente = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'docente@prueba.invalid', 'Docente') RETURNING id", [institucion])).rows[0].id;
    const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucion])).rows[0].id;
    const eventos = [];
    for (let numero = 0; numero < 4; numero++) {
      const tarea = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, publicada, fecha_limite) VALUES ($1, $2, $3, 'Tarea', true, clock_timestamp() + interval '1 day') RETURNING id", [institucion, curso, docente])).rows[0].id;
      const evento = (await datos.query("INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id, creado_en) VALUES ($1, $2, '2026-12-01T15:00:00Z'::timestamptz + $3::int * interval '1 second') RETURNING id", [institucion, tarea, numero])).rows[0].id;
      eventos.push({ institucion_id: institucion, evento_id: evento, tarea_id: tarea });
    }
    registros.push({ institucion, eventos });
  }
  const [a, b] = registros;
  await datos.exec("SET ROLE lms_aplicacion");
  const pool = { connect: async () => ({ query: (sql, parametros) => datos.query(sql, parametros), release: () => {} }) };
  const llamadas = [];
  const emisor = { enviarTareaPublicada: async evento => { llamadas.push(evento); return { evento_id: evento.evento_id, confirmacion_id: "confirmado" }; } };
  const consultar = async institucion => {
    await datos.query("SELECT set_config('app.institucion_id', $1, false)", [institucion]);
    return (await datos.query("SELECT id, enviado_en FROM eventos_tareas_publicadas ORDER BY creado_en, id")).rows;
  };

  await t.test("Respeta el limite, el orden y la institucion y no repite eventos enviados", async () => {
    assert.deepEqual(await enviarEventosTareasPendientes(pool, a.institucion, emisor, 1), { enviados: 1 });
    assert.deepEqual(llamadas, [a.eventos[0]]);
    const propios = await consultar(a.institucion);
    assert.ok(propios[0].enviado_en);
    assert.ok(propios.slice(1).every(fila => fila.enviado_en === null));
    assert.ok((await consultar(b.institucion)).every(fila => fila.enviado_en === null));
  });

  await t.test("Un fallo posterior no revierte los envios ya confirmados", async () => {
    const fallido = { enviarTareaPublicada: async evento => {
      if (evento.evento_id === a.eventos[2].evento_id) throw new Error("Servicio no disponible");
      return emisor.enviarTareaPublicada(evento);
    } };
    await assert.rejects(enviarEventosTareasPendientes(pool, a.institucion, fallido), /Servicio no disponible/);
    const propios = await consultar(a.institucion);
    assert.ok(propios[0].enviado_en);
    assert.ok(propios[1].enviado_en);
    assert.equal(propios[2].enviado_en, null);
    assert.equal(propios[3].enviado_en, null);
  });

  await t.test("No marca un evento si la confirmacion corresponde a otro identificador", async () => {
    const equivocado = { enviarTareaPublicada: async () => ({ evento_id: a.eventos[0].evento_id, confirmacion_id: "confirmado" }) };
    await assert.rejects(enviarEventosTareasPendientes(pool, a.institucion, equivocado), /no confirmo/);
    assert.equal((await consultar(a.institucion))[2].enviado_en, null);
  });

  await t.test("Si falla el registro local se reintenta con el mismo identificador original", async () => {
    let liberado = false;
    const fallido = { connect: async () => ({ query: async (sql, parametros) => { if (sql.includes("UPDATE eventos_tareas_publicadas")) throw new Error("Fallo al registrar envio"); return datos.query(sql, parametros); }, release: () => { liberado = true; } }) };
    await assert.rejects(enviarEventosTareasPendientes(fallido, a.institucion, emisor), /Fallo al registrar envio/);
    assert.equal(liberado, true);
    assert.equal((await consultar(a.institucion))[2].enviado_en, null);
    assert.deepEqual(await enviarEventosTareasPendientes(pool, a.institucion, emisor), { enviados: 2 });
    assert.deepEqual(llamadas.map(fila => fila.evento_id), [a.eventos[0].evento_id, a.eventos[1].evento_id, a.eventos[2].evento_id, a.eventos[2].evento_id, a.eventos[3].evento_id]);
    const cantidad = llamadas.length;
    assert.deepEqual(await enviarEventosTareasPendientes(pool, a.institucion, emisor), { enviados: 0 });
    assert.equal(llamadas.length, cantidad);
  });

  await t.test("No envia eventos de instituciones inactivas", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE instituciones SET activa = false WHERE id = $1", [b.institucion]);
    await datos.exec("SET ROLE lms_aplicacion");
    const cantidad = llamadas.length;
    assert.deepEqual(await enviarEventosTareasPendientes(pool, b.institucion, emisor), { enviados: 0 });
    assert.equal(llamadas.length, cantidad);
    assert.ok((await consultar(b.institucion)).every(fila => fila.enviado_en === null));
  });

  await t.test("Valida limites, emisor e institucion antes de abrir una conexion", async () => {
    let conexiones = 0;
    const sinConexion = { connect: async () => { conexiones++; throw new Error("No debe conectar"); } };
    for (const limite of [0, -1, 11, 1.5, "2", null]) await assert.rejects(enviarEventosTareasPendientes(sinConexion, a.institucion, emisor, limite), /limite/);
    await assert.rejects(enviarEventosTareasPendientes(sinConexion, a.institucion, {}), /emisor/);
    await assert.rejects(enviarEventosTareasPendientes(sinConexion, "invalido", emisor), /institucion/);
    assert.equal(conexiones, 0);
  });
});
