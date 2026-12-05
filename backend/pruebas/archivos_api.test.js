const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioArchivos } = require("../src/servicio_archivos");

test("El listado de materiales respeta inscripciones, instituciones y cargas pendientes", async t => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql", "008_archivos_curso.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  const usuarios = {};
  for (const rol of ["responsables_institucion", "docentes", "estudiantes"]) {
    usuarios[rol] = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucionA, `${rol}@a.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucionA, usuarios[rol].id, rol]);
  }
  const cursos = [];
  for (const [institucion, codigo] of [[institucionA, "MAT"], [institucionA, "VACIO"], [institucionB, "AJENO"]]) {
    cursos.push((await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, $2, $2) RETURNING id", [institucion, codigo])).rows[0].id);
  }
  const [curso, cursoVacio, cursoAjeno] = cursos;
  for (const rol of ["docentes", "estudiantes"]) await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)", [institucionA, curso, usuarios[rol].id, rol]);
  await datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes, estado, creado_en, disponible_en) SELECT $1, $2, $3, 'Material ' || n || '.pdf', 'application/pdf', 1024, 'disponible', '2026-12-01T15:00:00.123456Z'::timestamptz + (n / 3) * interval '1 second', '2026-12-01T16:00:00Z' FROM generate_series(1, 55) n", [institucionA, curso, usuarios.docentes.id]);
  const pendiente = (await datos.query("INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes) VALUES ($1, $2, $3, 'Pendiente.pdf', 'application/pdf', 2048) RETURNING id", [institucionA, curso, usuarios.docentes.id])).rows[0].id;
  const esperados = (await datos.query("SELECT id FROM archivos_curso WHERE estado = 'disponible' ORDER BY creado_en, id")).rows.map(fila => fila.id);
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = usuarios.estudiantes.cognito_sub;
  let fallo = false;
  let falloFirma = false;
  let falloDescarga = false;
  const descargadas = [];
  let errorComprobacion = null;
  let fallarConfirmacion = false;
  const comprobadas = [];
  const firmadas = [];
  const archivos = crearServicioArchivos({
    cargas: { descargar: async archivo => { descargadas.push(archivo); if (falloDescarga) throw new Error("detalle privado de descarga"); return { url: "https://descargas.invalid/material-temporal", metodo: "GET", vence_en_segundos: 300 }; }, comprobar: async archivo => { comprobadas.push(archivo); if (errorComprobacion) throw errorComprobacion; return true; }, firmar: async archivo => { firmadas.push(archivo); if (falloFirma) throw new Error("detalle privado de firma"); return { url: "https://cargas.invalid/subida-temporal", metodo: "PUT", vence_en_segundos: 300 }; } },
    resolverInstitucion: async () => { if (fallo) throw new Error("detalle privado"); return institucionA; },
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => { if (fallarConfirmacion && sql.includes("UPDATE archivos_curso SET estado")) throw new Error("detalle privado de confirmacion"); return datos.query(sql, parametros); }, release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, archivos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "X-Institucion-Id": institucionB };
  const contenidoArchivo = { nombre_original: " Guia.pdf ", tipo_contenido: "application/pdf", tamano_bytes: 2048 };
  const registrar = (contenido = contenidoArchivo, id = curso) => fetch(`${base}/api/archivos/cursos/${id}`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const prepararCarga = (idArchivo = pendiente, contenido = {}, idCurso = curso) => fetch(`${base}/api/archivos/cursos/${idCurso}/${idArchivo}/carga`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const confirmar = (idArchivo = pendiente, contenido = {}, idCurso = curso) => fetch(`${base}/api/archivos/cursos/${idCurso}/${idArchivo}/confirmacion`, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(contenido) });
  const descargar = (idArchivo = esperados[0], idCurso = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${idCurso}/${idArchivo}/descarga${sufijo}`, { headers });
  const consultar = (id = curso, sufijo = "") => fetch(`${base}/api/archivos/cursos/${id}${sufijo}`, { headers });

  await t.test("El estudiante pagina solo materiales disponibles sin exponer claves de S3", async () => {
    const primera = await consultar(curso, `?institucion_id=${institucionB}`);
    assert.equal(primera.status, 200);
    const a = await primera.json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.archivos.length, 50);
    assert.equal(b.archivos.length, 5);
    assert.equal(b.siguiente, null);
    const todas = [...a.archivos, ...b.archivos];
    assert.deepEqual(todas.map(fila => fila.id), esperados);
    assert.equal(new Set(todas.map(fila => fila.id)).size, 55);
    for (const fila of todas) {
      assert.equal(fila.estado, "disponible");
      assert.equal(fila.tamano_bytes, "1024");
      assert.deepEqual(Object.keys(fila).sort(), ["creado_en", "disponible_en", "estado", "id", "nombre_original", "tamano_bytes", "tipo_contenido"]);
    }
    assert.equal((await consultar(curso, `?despues=${pendiente}`)).status, 400);
  });

  await t.test("Docentes asignados y responsables pueden revisar las cargas pendientes", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const a = await (await consultar()).json();
      const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
      assert.equal(a.archivos.length + b.archivos.length, 56);
      assert.ok([...a.archivos, ...b.archivos].some(fila => fila.id === pendiente && fila.estado === "pendiente"));
    }
    assert.deepEqual(await (await consultar(cursoVacio)).json(), { archivos: [], siguiente: null });
    assert.equal((await consultar(cursoAjeno)).status, 404);
  });

  await t.test("Docentes y responsables registran cargas pendientes con su propia identidad", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await registrar();
      assert.equal(respuesta.status, 201);
      const archivo = (await respuesta.json()).archivo;
      assert.equal(archivo.curso_id, curso);
      assert.equal(archivo.nombre_original, "Guia.pdf");
      assert.equal(archivo.tipo_contenido, "application/pdf");
      assert.equal(archivo.tamano_bytes, "2048");
      assert.equal(archivo.estado, "pendiente");
      assert.equal(archivo.disponible_en, null);
      assert.ok(!Object.hasOwn(archivo, "clave_objeto"));
      await datos.exec("RESET ROLE");
      const registro = (await datos.query("SELECT institucion_id, autor_id, clave_objeto FROM archivos_curso WHERE id = $1", [archivo.id])).rows[0];
      assert.equal(registro.institucion_id, institucionA);
      assert.equal(registro.autor_id, usuarios[rol].id);
      assert.equal(registro.clave_objeto, `instituciones/${institucionA}/cursos/${curso}/archivos/${archivo.id}`);
      await datos.exec("SET ROLE lms_aplicacion");
    }
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.equal(a.archivos.length + b.archivos.length, 55);
    assert.equal((await registrar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await descargar()).status, 200);
    assert.equal((await confirmar()).status, 403);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida metadatos y rechaza autores, claves o estados enviados por el cliente", async () => {
    for (const contenido of [null, [], {}, { ...contenidoArchivo, nombre_original: " " }, { ...contenidoArchivo, nombre_original: "carpeta/archivo.pdf" }, { ...contenidoArchivo, nombre_original: "x".repeat(256) }, { ...contenidoArchivo, tipo_contenido: "invalido" }, { ...contenidoArchivo, tamano_bytes: 0 }, { ...contenidoArchivo, tamano_bytes: -1 }, { ...contenidoArchivo, tamano_bytes: 1.5 }, { ...contenidoArchivo, tamano_bytes: "2048" }, { ...contenidoArchivo, tamano_bytes: Number.MAX_SAFE_INTEGER + 1 }, { ...contenidoArchivo, autor_id: usuarios.docentes.id }, { ...contenidoArchivo, institucion_id: institucionB }, { ...contenidoArchivo, clave_objeto: "otra/clave" }, { ...contenidoArchivo, estado: "disponible" }]) assert.equal((await registrar(contenido)).status, 400);
    assert.equal((await registrar(contenidoArchivo, "invalido")).status, 400);
    assert.equal((await registrar(contenidoArchivo, cursoAjeno)).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    assert.equal((await registrar(contenidoArchivo, cursoVacio)).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
    const url = `${base}/api/archivos/cursos/${curso}`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "archivo" })).status, 415);
    assert.equal((await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: "{invalido" })).status, 400);
    assert.equal((await registrar({ ...contenidoArchivo, nombre_original: "x".repeat(5000) })).status, 413);
  });

  await t.test("Estudiantes inscritos, docentes y responsables descargan solo materiales disponibles", async () => {
    for (const rol of ["estudiantes", "docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await descargar(esperados[0], curso, "?clave_objeto=otro/archivo&institucion_id=ajena");
      assert.equal(respuesta.status, 200);
      assert.equal(respuesta.headers.get("cache-control"), "no-store");
      const dato = (await respuesta.json()).descarga;
      assert.equal(dato.metodo, "GET");
      assert.equal(dato.vence_en_segundos, 300);
      const archivo = descargadas[descargadas.length - 1];
      assert.equal(archivo.id, esperados[0]);
      assert.equal(archivo.clave_objeto, `instituciones/${institucionA}/cursos/${curso}/archivos/${esperados[0]}`);
      assert.equal((await descargar(pendiente)).status, 404);
    }
    const cantidad = descargadas.length;
    assert.equal((await descargar(esperados[0], cursoAjeno)).status, 404);
    assert.equal((await descargar(esperados[0], cursoVacio)).status, 404);
    assert.equal((await descargar("00000000-0000-4000-8000-000000000099")).status, 404);
    assert.equal((await descargar("invalido")).status, 400);
    assert.equal((await descargar(esperados[0], "invalido")).status, 400);
    assert.equal(descargadas.length, cantidad);
    const url = `${base}/api/archivos/cursos/${curso}/${esperados[0]}/descarga`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "POST", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET");
  });

  await t.test("Un fallo al preparar la descarga no revela detalles del almacenamiento", async () => {
    falloDescarga = true;
    const respuesta = await descargar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    falloDescarga = false;
  });

  await t.test("Prepara la carga pendiente con metadatos de la base y permiso sobre el curso", async () => {
    for (const rol of ["docentes", "responsables_institucion"]) {
      identidad = usuarios[rol].cognito_sub;
      const respuesta = await prepararCarga();
      assert.equal(respuesta.status, 200);
      assert.equal((await respuesta.json()).carga.vence_en_segundos, 300);
      const archivo = firmadas[firmadas.length - 1];
      assert.equal(archivo.id, pendiente);
      assert.equal(archivo.clave_objeto, `instituciones/${institucionA}/cursos/${curso}/archivos/${pendiente}`);
      assert.equal(archivo.tipo_contenido, "application/pdf");
      assert.equal(archivo.tamano_bytes, "2048");
      assert.equal(archivo.estado, "pendiente");
    }
    const cantidad = firmadas.length;
    assert.equal((await prepararCarga(esperados[0])).status, 409);
    assert.equal((await prepararCarga(pendiente, {}, cursoAjeno)).status, 404);
    assert.equal((await prepararCarga("invalido")).status, 400);
    for (const contenido of [null, [], { clave_objeto: "otra/clave" }, { tamano_bytes: 1 }, { bucket: "otro" }]) assert.equal((await prepararCarga(pendiente, contenido)).status, 400);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await descargar()).status, 200);
    assert.equal((await confirmar()).status, 403);
    await datos.exec("RESET ROLE");
    const otro = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), 'otro@a.invalid', 'Otro docente') RETURNING id, cognito_sub", [institucionA])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucionA, otro.id]);
    await datos.query("INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, 'docentes')", [institucionA, curso, otro.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = otro.cognito_sub;
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await descargar()).status, 200);
    assert.equal((await confirmar()).status, 404);
    assert.equal(firmadas.length, cantidad);
    identidad = usuarios.responsables_institucion.cognito_sub;
    const url = `${base}/api/archivos/cursos/${curso}/${pendiente}/carga`;
    assert.equal((await fetch(url, { method: "POST" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "POST");
  });

  await t.test("Un fallo al firmar no publica el archivo ni revela detalles privados", async () => {
    falloFirma = true;
    const respuesta = await prepararCarga();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    falloFirma = false;
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT estado, disponible_en FROM archivos_curso WHERE id = $1", [pendiente])).rows, [{ estado: "pendiente", disponible_en: null }]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("La confirmacion mantiene pendiente el archivo ante un fallo de S3 o de la base", async () => {
    for (const estado of [409, 503]) {
      errorComprobacion = Object.assign(new Error("detalle privado"), estado === 409 ? { estado } : {});
      const respuesta = await confirmar();
      assert.equal(respuesta.status, estado);
      assert.ok(!(await respuesta.text()).includes("detalle privado"));
    }
    errorComprobacion = null;
    fallarConfirmacion = true;
    assert.equal((await confirmar()).status, 503);
    fallarConfirmacion = false;
    await datos.exec("RESET ROLE");
    assert.deepEqual((await datos.query("SELECT estado, disponible_en FROM archivos_curso WHERE id = $1", [pendiente])).rows, [{ estado: "pendiente", disponible_en: null }]);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Confirma solo archivos autorizados y repetir no cambia la fecha ni consulta otra vez S3", async () => {
    const cantidad = comprobadas.length;
    assert.equal((await confirmar("invalido")).status, 400);
    assert.equal((await confirmar(pendiente, { estado: "disponible" })).status, 400);
    assert.equal((await confirmar(pendiente, {}, cursoAjeno)).status, 404);
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await confirmar()).status, 403);
    await datos.exec("RESET ROLE");
    const otro = (await datos.query("SELECT cognito_sub FROM usuarios WHERE correo = 'otro@a.invalid'")).rows[0];
    await datos.exec("SET ROLE lms_aplicacion");
    identidad = otro.cognito_sub;
    assert.equal((await confirmar()).status, 404);
    assert.equal(comprobadas.length, cantidad);
    identidad = usuarios.docentes.cognito_sub;
    const respuesta = await confirmar();
    assert.equal(respuesta.status, 200);
    const original = (await respuesta.json()).archivo;
    assert.equal(original.id, pendiente);
    assert.equal(original.estado, "disponible");
    assert.ok(original.disponible_en);
    assert.ok(!Object.hasOwn(original, "clave_objeto"));
    assert.equal(comprobadas.length, cantidad + 1);
    assert.deepEqual((await (await confirmar()).json()).archivo, original);
    identidad = usuarios.responsables_institucion.cognito_sub;
    assert.deepEqual((await (await confirmar()).json()).archivo, original);
    assert.equal(comprobadas.length, cantidad + 1);
    assert.equal((await prepararCarga()).status, 409);
    identidad = usuarios.estudiantes.cognito_sub;
    const a = await (await consultar()).json();
    const b = await (await consultar(curso, `?despues=${a.siguiente}`)).json();
    assert.ok([...a.archivos, ...b.archivos].some(fila => fila.id === pendiente && fila.estado === "disponible"));
    assert.equal((await descargar(pendiente)).status, 200);
    const url = `${base}/api/archivos/cursos/${curso}/${pendiente}/confirmacion`;
    assert.equal((await fetch(url, { method: "PUT" })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT");
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Exige inscripcion y el rol vigente aunque el token afirme administrar", async () => {
    identidad = usuarios.estudiantes.cognito_sub;
    assert.equal((await consultar(cursoVacio)).status, 404);
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios_roles SET rol = 'docentes' WHERE usuario_id = $1", [usuarios.estudiantes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await registrar()).status, 404);
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await descargar()).status, 404);
    assert.equal((await confirmar()).status, 404);
    identidad = usuarios.docentes.cognito_sub;
    await datos.exec("RESET ROLE");
    await datos.query("DELETE FROM cursos_participantes WHERE usuario_id = $1", [usuarios.docentes.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await registrar()).status, 404);
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await descargar()).status, 404);
    assert.equal((await confirmar()).status, 404);
    identidad = usuarios.responsables_institucion.cognito_sub;
  });

  await t.test("Valida autenticacion, metodo, identificadores y cursores", async () => {
    assert.equal((await consultar("invalido")).status, 400);
    assert.equal((await consultar(curso, "?despues=invalido")).status, 400);
    assert.equal((await consultar(cursoVacio, `?despues=${pendiente}`)).status, 400);
    const url = `${base}/api/archivos/cursos/${curso}`;
    assert.equal((await fetch(url)).status, 401);
    const metodo = await fetch(url, { method: "PUT", headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "GET, POST");
  });

  await t.test("Bloquea cursos, usuarios e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 404);
    assert.equal((await registrar()).status, 404);
    assert.equal((await prepararCarga()).status, 404);
    assert.equal((await descargar()).status, 404);
    assert.equal((await confirmar()).status, 404);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE usuarios SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await registrar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await confirmar()).status, 403);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await consultar()).status, 403);
    assert.equal((await registrar()).status, 403);
    assert.equal((await prepararCarga()).status, 403);
    assert.equal((await descargar()).status, 403);
    assert.equal((await confirmar()).status, 403);
  });

  await t.test("Oculta los detalles de errores internos", async () => {
    fallo = true;
    const respuesta = await consultar();
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    const registro = await registrar();
    assert.equal(registro.status, 503);
    assert.ok(!(await registro.text()).includes("detalle privado"));
  });
});
