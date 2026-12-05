const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioArchivos } = require("../src/servicio_archivos");

test("Los estudiantes registran adjuntos solo en su entrega dentro del plazo", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  const carpeta = path.join(__dirname, "../migraciones");
  for (const archivo of (await fs.readdir(carpeta)).filter(nombre => nombre.endsWith(".sql")).sort()) await datos.exec(await fs.readFile(path.join(carpeta, archivo), "utf8"));
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const [nombre, rol] of [["alumno", "estudiantes"], ["otro", "estudiantes"], ["docente", "docentes"]]) {
    usuarios[nombre] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${nombre}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuarios[nombre].id, rol]);
  }
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionA])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica B') RETURNING id", [institucionB])).rows[0].id;
  for (const nombre of ["alumno", "otro"]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios[nombre].id]);
  const tareas = {};
  const entregas = {};
  for (const [nombre, publicada, plazo] of [["abierta", true, 3600000], ["vencida", true, -3600000], ["borrador", false, 3600000], ["sinentrega", true, 3600000]]) {
    tareas[nombre] = (await datos.query("INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, fecha_limite, publicada) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [institucionA, curso, usuarios.docente.id, nombre, new Date(Date.now() + plazo).toISOString(), publicada])).rows[0].id;
    if (nombre !== "sinentrega") entregas[nombre] = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta propia') RETURNING id", [institucionA, tareas[nombre], usuarios.alumno.id])).rows[0].id;
  }
  const entregaOtro = (await datos.query("INSERT INTO entregas (institucion_id, tarea_id, usuario_id, contenido) VALUES ($1, $2, $3, 'Respuesta del otro alumno') RETURNING id", [institucionA, tareas.abierta, usuarios.otro.id])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.alumno.cognito_sub;
  let fallo = false;
  let falloFirma = false;
  let falloDescarga = false;
  const descargadas = [];
  let errorComprobacion = null;
  let fallarFechaEntrega = false;
  let vencerDuranteComprobacion = false;
  const comprobadas = [];
  const firmadas = [];
  const archivos = crearServicioArchivos({
    cargas: { descargar: async archivo => { descargadas.push(archivo); if (falloDescarga) throw new Error("detalle privado de descarga"); return { url: "https://descargas.invalid/adjunto", metodo: "GET", vence_en_segundos: 300 }; }, comprobar: async archivo => { comprobadas.push(archivo); if (errorComprobacion) throw errorComprobacion; if (vencerDuranteComprobacion) await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]); return true; }, firmar: async archivo => { firmadas.push(archivo); if (falloFirma) throw new Error("detalle privado de firma"); return { url: "https://cargas.invalid/adjunto", metodo: "PUT", vence_en_segundos: archivo.vence_en_segundos }; } },
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => { if (fallarFechaEntrega && sql.includes("UPDATE entregas e SET entregada_en")) throw new Error("detalle privado de fecha"); return datos.query(sql, parametros); }, release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, archivos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB, "X-Usuario-Id": usuarios.otro.id };
  const contenidoArchivo = { nombre_original: " Respuesta.pdf ", tipo_contenido: "application/pdf", tamano_bytes: 4096 };
  const registrar = (contenido = contenidoArchivo, tarea = tareas.abierta, idCurso = curso) => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/mi-entrega?usuario_id=${usuarios.otro.id}`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  let archivoPropio;
  let archivoOtro;
  const descargar = (idArchivo = archivoPropio.id, tarea = tareas.abierta, idCurso = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/mi-entrega/${idArchivo}/descarga${sufijo}`, { headers });
  const listar = (tarea = tareas.abierta, idCurso = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/mi-entrega${sufijo}`, { headers });
  const confirmar = (idArchivo = archivoPropio.id, contenido = {}, tarea = tareas.abierta, idCurso = curso) => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/mi-entrega/${idArchivo}/confirmacion`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const prepararCarga = (idArchivo = archivoPropio.id, contenido = {}, tarea = tareas.abierta, idCurso = curso) => fetch(`${base}/api/archivos/cursos/${idCurso}/tareas/${tarea}/mi-entrega/${idArchivo}/carga`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });

  await t.test("Registra el archivo pendiente en la entrega propia sin aceptar identidades del cliente", async () => {
    const respuesta = await registrar();
    assert.equal(respuesta.status, 201);
    archivoPropio = (await respuesta.json()).archivo;
    assert.equal(archivoPropio.entrega_id, entregas.abierta);
    assert.equal(archivoPropio.nombre_original, "Respuesta.pdf");
    assert.equal(archivoPropio.tipo_contenido, "application/pdf");
    assert.equal(archivoPropio.tamano_bytes, "4096");
    assert.equal(archivoPropio.estado, "pendiente");
    assert.equal(archivoPropio.disponible_en, null);
    assert.ok(!Object.hasOwn(archivoPropio, "clave_objeto"));
    await datos.exec("RESET ROLE");
    const registro = (await datos.query("SELECT institucion_id, usuario_id, clave_objeto FROM archivos_entrega WHERE id = $1", [archivoPropio.id])).rows[0];
    assert.equal(registro.institucion_id, institucionA);
    assert.equal(registro.usuario_id, usuarios.alumno.id);
    assert.equal(registro.clave_objeto, `instituciones/${institucionA}/entregas/${entregas.abierta}/archivos/${archivoPropio.id}`);
    assert.equal((await datos.query("SELECT contenido FROM entregas WHERE id = $1", [entregas.abierta])).rows[0].contenido, "Respuesta propia");
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Cada estudiante registra el archivo en su propia entrega", async () => {
    identidad = usuarios.otro.cognito_sub;
    const respuesta = await registrar();
    assert.equal(respuesta.status, 201);
    const archivo = (await respuesta.json()).archivo;
    archivoOtro = archivo;
    assert.equal(archivo.entrega_id, entregaOtro);
    assert.notEqual(archivo.id, archivoPropio.id);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("Firma solo el adjunto propio pendiente y no acepta claves o identidades externas", async () => {
    const respuesta = await prepararCarga();
    assert.equal(respuesta.status, 200);
    assert.equal((await respuesta.json()).carga.vence_en_segundos, 300);
    const firmado = firmadas[firmadas.length - 1];
    assert.equal(firmado.id, archivoPropio.id);
    assert.equal(firmado.clave_objeto, `instituciones/${institucionA}/entregas/${entregas.abierta}/archivos/${archivoPropio.id}`);
    assert.equal(firmado.tamano_bytes, "4096");
    assert.equal((await descargar()).status, 404);
    assert.equal((await prepararCarga(archivoOtro.id)).status, 404);
    assert.equal((await prepararCarga(archivoPropio.id, {}, tareas.abierta, cursoAjeno)).status, 404);
    assert.equal((await prepararCarga("invalido")).status, 400);
    for (const contenido of [null, [], { clave_objeto: "otra/clave" }, { usuario_id: usuarios.otro.id }]) assert.equal((await prepararCarga(archivoPropio.id, contenido)).status, 400);
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await confirmar()).status, 404);
    assert.equal((await prepararCarga(archivoOtro.id)).status, 200);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await confirmar()).status, 403);
    identidad = usuarios.alumno.cognito_sub;
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.abierta}/mi-entrega/${archivoPropio.id}/carga`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
  });

  await t.test("Reduce el vencimiento al tiempo restante y bloquea adjuntos disponibles o tareas cerradas", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '60 seconds' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const carga = (await (await prepararCarga()).json()).carga;
    assert.ok(carga.vence_en_segundos > 0 && carga.vence_en_segundos <= 60);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const cantidad = firmadas.length;
    assert.equal((await prepararCarga()).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 hour' WHERE id = $1", [tareas.abierta]);
    await datos.query("UPDATE archivos_entrega SET estado = 'disponible', disponible_en = clock_timestamp() WHERE id = $1", [archivoPropio.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await prepararCarga()).status, 409);
    assert.equal(firmadas.length, cantidad);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE archivos_entrega SET estado = 'pendiente', disponible_en = NULL WHERE id = $1", [archivoPropio.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    falloFirma = true;
    const fallo = await prepararCarga();
    assert.equal(fallo.status, 503);
    assert.ok(!(await fallo.text()).includes("detalle privado"));
    falloFirma = false;
  });

  await t.test("Un fallo de comprobacion o de fecha revierte la confirmacion completa", async () => {
    await datos.exec("RESET ROLE");
    const antes = (await datos.query("SELECT entregada_en FROM entregas WHERE id = $1", [entregas.abierta])).rows[0].entregada_en;
    await datos.exec("SET ROLE lms_aplicacion");
    for (const estado of [409, 503]) {
      errorComprobacion = Object.assign(new Error("detalle privado"), estado === 409 ? { estado } : {});
      const respuesta = await confirmar();
      assert.equal(respuesta.status, estado);
      assert.ok(!(await respuesta.text()).includes("detalle privado"));
    }
    errorComprobacion = null;
    fallarFechaEntrega = true;
    assert.equal((await confirmar()).status, 503);
    fallarFechaEntrega = false;
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT estado, disponible_en FROM archivos_entrega WHERE id = $1", [archivoPropio.id])).rows, [{ estado: "pendiente", disponible_en: null }]);
    assert.deepEqual((await datos.query("SELECT entregada_en FROM entregas WHERE id = $1", [entregas.abierta])).rows[0].entregada_en, antes);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("La confirmacion exige propiedad y revalida el plazo despues de comprobar S3", async () => {
    const cantidad = comprobadas.length;
    assert.equal((await confirmar(archivoOtro.id)).status, 404);
    assert.equal((await confirmar("invalido")).status, 400);
    assert.equal((await confirmar(archivoPropio.id, { estado: "disponible" })).status, 400);
    assert.equal((await confirmar(archivoPropio.id, {}, tareas.abierta, cursoAjeno)).status, 404);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await confirmar()).status, 403);
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await confirmar()).status, 404);
    identidad = usuarios.alumno.cognito_sub;
    assert.equal(comprobadas.length, cantidad);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await confirmar()).status, 409);
    assert.equal(comprobadas.length, cantidad);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 hour' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    vencerDuranteComprobacion = true;
    assert.equal((await confirmar()).status, 409);
    vencerDuranteComprobacion = false;
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT estado FROM archivos_entrega WHERE id = $1", [archivoPropio.id])).rows[0].estado, "pendiente");
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Confirma el adjunto y la fecha de entrega una sola vez", async () => {
    const cantidad = comprobadas.length;
    const respuesta = await confirmar();
    assert.equal(respuesta.status, 200);
    const original = (await respuesta.json()).archivo;
    assert.equal(original.id, archivoPropio.id);
    assert.equal(original.entrega_id, entregas.abierta);
    assert.equal(original.estado, "disponible");
    assert.ok(original.disponible_en);
    assert.ok(!Object.hasOwn(original, "clave_objeto"));
    assert.deepEqual((await (await confirmar()).json()).archivo, original);
    assert.equal(comprobadas.length, cantidad + 1);
    assert.equal((await prepararCarga()).status, 409);
    await datos.exec("RESET ROLE");
    const entregadaEn = (await datos.query("SELECT entregada_en FROM entregas WHERE id = $1", [entregas.abierta])).rows[0].entregada_en;
    assert.equal(new Date(entregadaEn).toISOString(), original.disponible_en);
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.deepEqual((await (await confirmar()).json()).archivo, original);
    assert.equal(comprobadas.length, cantidad + 1);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 hour' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.abierta}/mi-entrega/${archivoPropio.id}/confirmacion`;
    assert.equal((await fetch(url, { method: "PUT" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
  });

  await t.test("Descarga solo el adjunto propio confirmado y permite revisarlo despues del cierre", async () => {
    const respuesta = await descargar(archivoPropio.id, tareas.abierta, curso, "?clave_objeto=otro/archivo&usuario_id=otro");
    assert.equal(respuesta.status, 200);
    assert.equal(respuesta.headers.get("cache-control"), "no-store");
    assert.deepEqual((await respuesta.json()).descarga, { url: "https://descargas.invalid/adjunto", metodo: "GET", vence_en_segundos: 300 });
    const archivo = descargadas[descargadas.length - 1];
    assert.equal(archivo.id, archivoPropio.id);
    assert.equal(archivo.nombre_original, "Respuesta.pdf");
    assert.equal(archivo.clave_objeto, `instituciones/${institucionA}/entregas/${entregas.abierta}/archivos/${archivoPropio.id}`);
    const cantidad = descargadas.length;
    assert.equal((await descargar(archivoOtro.id)).status, 404);
    assert.equal((await descargar(archivoPropio.id, tareas.abierta, cursoAjeno)).status, 404);
    assert.equal((await descargar("invalido")).status, 400);
    assert.equal((await descargar(archivoPropio.id, "invalido")).status, 400);
    identidad = usuarios.otro.cognito_sub;
    assert.equal((await descargar()).status, 404);
    assert.equal((await descargar(archivoOtro.id)).status, 404);
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await descargar()).status, 403);
    identidad = usuarios.alumno.cognito_sub;
    assert.equal(descargadas.length, cantidad);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await descargar()).status, 200);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 hour' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.abierta}/mi-entrega/${archivoPropio.id}/descarga`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Un fallo al firmar la descarga no revela detalles internos", async () => {
    falloDescarga = true;
    const respuesta = await descargar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    falloDescarga = false;
  });

  await t.test("Rechaza borradores, plazos vencidos, cursos ajenos y entregas que aun no existen", async () => {
    assert.equal((await registrar(contenidoArchivo, tareas.vencida)).status, 409);
    assert.equal((await registrar(contenidoArchivo, tareas.borrador)).status, 404);
    assert.equal((await registrar(contenidoArchivo, tareas.sinentrega)).status, 404);
    assert.equal((await registrar(contenidoArchivo, tareas.abierta, cursoAjeno)).status, 404);
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT id FROM archivos_entrega")).rows.length, 2);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Pagina los adjuntos propios con sus estados y conserva la precision del cursor", async () => {
    await datos.exec("RESET ROLE");
    await datos.query(`INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes, estado, creado_en, disponible_en)
      SELECT $1, $2, $3, 'Adjunto ' || n || '.pdf', 'application/pdf', 1024,
        CASE WHEN n % 2 = 0 THEN 'disponible' ELSE 'pendiente' END,
        '2026-12-01T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 second',
        CASE WHEN n % 2 = 0 THEN clock_timestamp() ELSE NULL END FROM generate_series(1, 54) n`,
      [institucionA, entregas.abierta, usuarios.alumno.id]);
    const esperados = (await datos.query("SELECT id FROM archivos_entrega WHERE entrega_id = $1 ORDER BY creado_en, id", [entregas.abierta])).rows.map(fila => fila.id);
    await datos.exec("SET ROLE lms_aplicacion");
    const respuesta = await listar(tareas.abierta, curso, `?usuario_id=${usuarios.otro.id}`);
    assert.equal(respuesta.status, 200);
    const a = await respuesta.json();
    const b = await (await listar(tareas.abierta, curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.archivos.length, 50);
    assert.equal(b.archivos.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.archivos, ...b.archivos];
    assert.deepEqual(todas.map(fila => fila.id), esperados);
    assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
    assert.ok(todas.some(fila => fila.estado === "pendiente"));
    assert.ok(todas.some(fila => fila.estado === "disponible"));
    for (const fila of todas) assert.deepEqual(Object.keys(fila).sort(), ["creado_en", "disponible_en", "estado", "id", "nombre_original", "tamano_bytes", "tipo_contenido"]);
    identidad = usuarios.otro.cognito_sub;
    const otros = await (await listar()).json();
    assert.equal(otros.archivos.length, 1);
    assert.equal(otros.archivos[0].id, archivoOtro.id);
    identidad = usuarios.alumno.cognito_sub;
  });

  await t.test("Consulta despues del cierre y rechaza cursores de otra entrega o referencias ajenas", async () => {
    assert.equal((await listar(tareas.abierta, curso, `?despues=${archivoOtro.id}`)).status, 400);
    assert.equal((await listar(tareas.abierta, curso, "?despues=invalido")).status, 400);
    assert.equal((await listar("invalido")).status, 400);
    assert.equal((await listar(tareas.abierta, "invalido")).status, 400);
    assert.equal((await listar(tareas.abierta, cursoAjeno)).status, 404);
    assert.equal((await listar(tareas.borrador)).status, 404);
    assert.equal((await listar(tareas.sinentrega)).status, 404);
    assert.deepEqual(await (await listar(tareas.vencida)).json(), { archivos: [], siguiente: null });
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() - interval '1 second' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await listar()).status, 200);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE tareas SET fecha_limite = clock_timestamp() + interval '1 hour' WHERE id = $1", [tareas.abierta]);
    await datos.exec("SET ROLE lms_aplicacion");
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.abierta}/mi-entrega`;
    assert.equal((await fetch(url)).status, 401);
  });

  await t.test("Valida metadatos, campos protegidos, identificadores y solicitudes HTTP", async () => {
    for (const contenido of [null, [], {}, { ...contenidoArchivo, usuario_id: usuarios.otro.id }, { ...contenidoArchivo, entrega_id: entregaOtro }, { ...contenidoArchivo, estado: "disponible" }, { ...contenidoArchivo, clave_objeto: "otra/clave" }, { ...contenidoArchivo, tamano_bytes: 0 }, { ...contenidoArchivo, nombre_original: "carpeta/archivo.pdf" }]) assert.equal((await registrar(contenido)).status, 400);
    assert.equal((await registrar(contenidoArchivo, "invalido")).status, 400);
    assert.equal((await registrar(contenidoArchivo, tareas.abierta, "invalido")).status, 400);
    const url = `${base}/api/archivos/cursos/${curso}/tareas/${tareas.abierta}/mi-entrega`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const metodo = await fetch(url, { method: "DELETE", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "archivo" })).status, 415);
    assert.equal((await registrar({ ...contenidoArchivo, nombre_original: "x".repeat(5000) })).status, 413);
  });

  await t.test("Exige rol de estudiante e inscripcion vigente", async () => {
    identidad = usuarios.docente.cognito_sub;
    assert.equal((await registrar()).status, 403);
    assert.equal((await listar()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await confirmar()).status, 403);
    identidad = usuarios.alumno.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await registrar()).status, 404);
    assert.equal((await listar()).status, 404);
    assert.equal((await descargar()).status, 404);
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await confirmar()).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'estudiantes')", [institucionA, curso, usuarios.alumno.id]);
    await datos.query("DELETE FROM usuarios_roles WHERE usuario_id = $1", [usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await registrar()).status, 403);
    assert.equal((await listar()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await confirmar()).status, 403);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'estudiantes')", [institucionA, usuarios.alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await registrar()).status, 404);
    assert.equal((await listar()).status, 404);
    assert.equal((await descargar()).status, 404);
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await confirmar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await registrar()).status, 403);
    assert.equal((await listar()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await confirmar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await registrar()).status, 403);
    assert.equal((await listar()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await confirmar()).status, 403);
  });

  await t.test("Oculta detalles internos cuando falla el servicio", async () => {
    fallo = true;
    const respuesta = await registrar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const listado = await listar();
    assert.equal(listado.status, 503);
    assert.ok(!(await listado.text()).includes("detalle privado"));
  });
});
