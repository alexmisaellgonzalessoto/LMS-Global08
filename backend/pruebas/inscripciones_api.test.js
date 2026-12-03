const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { crearServidor } = require("../src/servidor");
const { crearServicioCursos } = require("../src/servicio_cursos");

test("Las inscripciones se autorizan por institucion y rol vigente", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  for (const archivo of ["001_instituciones_usuarios.sql", "002_rol_aplicacion.sql", "003_cursos_clases.sql"]) {
    await datos.exec(await fs.readFile(path.join(__dirname, "../migraciones", archivo), "utf8"));
  }
  const institucionA = "00000000-0000-4000-8000-000000000001";
  const institucionB = "00000000-0000-4000-8000-000000000002";
  await datos.query("INSERT INTO instituciones (id, codigo, nombre) VALUES ($1, 'A', 'Institucion A'), ($2, 'B', 'Institucion B')", [institucionA, institucionB]);
  async function crearUsuario(institucion, rol) {
    const usuario = (await datos.query("INSERT INTO usuarios (institucion_id, cognito_sub, correo, nombre) VALUES ($1, gen_random_uuid(), $2, $2) RETURNING id, cognito_sub", [institucion, `${rol}@prueba.invalid`])).rows[0];
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, $3)", [institucion, usuario.id, rol]);
    return usuario;
  }
  const responsable = await crearUsuario(institucionA, "responsables_institucion");
  const alumno = await crearUsuario(institucionA, "estudiantes");
  const ajeno = await crearUsuario(institucionB, "estudiantes");
  const curso = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica') RETURNING id", [institucionA])).rows[0].id;
  const cursoAjeno = (await datos.query("INSERT INTO cursos (institucion_id, codigo, nombre) VALUES ($1, 'MAT', 'Matematica B') RETURNING id", [institucionB])).rows[0].id;
  await datos.exec("SET ROLE lms_aplicacion");
  let identidad = responsable.cognito_sub;
  let fallarRetirada = false;
  const cursos = crearServicioCursos({
    resolverInstitucion: async () => institucionA,
    abrirPool: () => ({ connect: async () => ({ query: (sql, parametros) => {
      if (fallarRetirada && sql.startsWith("DELETE FROM cursos_participantes")) throw new Error("detalle privado");
      return datos.query(sql, parametros);
    }, release: () => {} }), end: async () => {} })
  });
  const servidor = crearServidor({ verificador: { verify: async () => ({ sub: identidad, "cognito:groups": ["administradores"] }) }, cursos });
  await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => servidor.close(resolve)));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const headers = { Authorization: "Bearer prueba", "Content-Type": "application/json", "X-Institucion-Id": institucionB };
  const inscribir = (cursoId, usuarioId, contenido = { rol: "estudiantes" }) => fetch(`${base}/api/academico/cursos/${cursoId}/participantes/${usuarioId}`, { method: "PUT", headers, body: JSON.stringify(contenido) });
  const retirar = (cursoId, usuarioId) => fetch(`${base}/api/academico/cursos/${cursoId}/participantes/${usuarioId}`, { method: "DELETE", headers });

  await t.test("La inscripcion habilita el curso para el estudiante y no se duplica al repetirla", async () => {
    identidad = alumno.cognito_sub;
    assert.deepEqual((await (await fetch(`${base}/api/academico/cursos`, { headers })).json()).cursos, []);
    identidad = responsable.cognito_sub;
    for (let intento = 0; intento < 2; intento++) {
      const respuesta = await inscribir(curso, alumno.id);
      assert.equal(respuesta.status, 200);
      assert.deepEqual(await respuesta.json(), { participante: { curso_id: curso, usuario_id: alumno.id, rol: "estudiantes" } });
    }
    identidad = alumno.cognito_sub;
    assert.deepEqual((await (await fetch(`${base}/api/academico/cursos`, { headers })).json()).cursos.map(curso => curso.id), [curso]);
    identidad = responsable.cognito_sub;
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT * FROM cursos_participantes")).rows.length, 1);
    await datos.exec("SET ROLE lms_aplicacion");
  });

  await t.test("Exige el rol global antes de cambiar la inscripcion a docente", async () => {
    assert.equal((await inscribir(curso, alumno.id, { rol: "docentes" })).status, 409);
    await datos.exec("RESET ROLE");
    await datos.query("INSERT INTO usuarios_roles VALUES ($1, $2, 'docentes')", [institucionA, alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await inscribir(curso, alumno.id, { rol: "docentes" })).status, 200);
  });

  await t.test("Impide mezclar instituciones y rechaza usuarios sin permiso de gestion", async () => {
    assert.equal((await inscribir(curso, ajeno.id)).status, 404);
    assert.equal((await inscribir(cursoAjeno, alumno.id)).status, 404);
    identidad = alumno.cognito_sub;
    assert.equal((await inscribir(curso, alumno.id)).status, 403);
    identidad = responsable.cognito_sub;
  });

  await t.test("Valida identificadores y solo acepta el rol academico", async () => {
    assert.equal((await inscribir("invalido", alumno.id)).status, 400);
    assert.equal((await inscribir(curso, "invalido")).status, 400);
    for (const contenido of [null, [], {}, { rol: "administradores" }, { rol: "estudiantes", institucion_id: institucionB }]) {
      assert.equal((await inscribir(curso, alumno.id, contenido)).status, 400);
    }
    const url = `${base}/api/academico/cursos/${curso}/participantes/${alumno.id}`;
    assert.equal((await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: '{"rol":"estudiantes"}' })).status, 401);
    const metodo = await fetch(url, { headers });
    assert.equal(metodo.status, 405);
    assert.equal(metodo.headers.get("allow"), "PUT, DELETE");
  });

  await t.test("Un fallo al retirar conserva la inscripcion y oculta errores internos", async () => {
    fallarRetirada = true;
    const respuesta = await retirar(curso, alumno.id);
    assert.equal(respuesta.status, 503);
    assert.ok(!(await respuesta.text()).includes("detalle privado"));
    fallarRetirada = false;
    identidad = alumno.cognito_sub;
    assert.deepEqual((await (await fetch(`${base}/api/academico/cursos`, { headers })).json()).cursos.map(curso => curso.id), [curso]);
    identidad = responsable.cognito_sub;
  });

  await t.test("Protege la retirada frente a otras instituciones y usuarios sin permiso", async () => {
    assert.equal((await retirar(curso, ajeno.id)).status, 404);
    assert.equal((await retirar(cursoAjeno, alumno.id)).status, 404);
    assert.equal((await retirar("invalido", alumno.id)).status, 400);
    assert.equal((await retirar(curso, "invalido")).status, 400);
    assert.equal((await fetch(`${base}/api/academico/cursos/${curso}/participantes/${alumno.id}`, { method: "DELETE" })).status, 401);
    identidad = alumno.cognito_sub;
    assert.equal((await retirar(curso, alumno.id)).status, 403);
    identidad = responsable.cognito_sub;
  });

  await t.test("Retirar es repetible y elimina solo el acceso al curso", async () => {
    for (let intento = 0; intento < 2; intento++) {
      const respuesta = await retirar(curso, alumno.id);
      assert.equal(respuesta.status, 204);
      assert.equal(await respuesta.text(), "");
    }
    identidad = alumno.cognito_sub;
    assert.deepEqual((await (await fetch(`${base}/api/academico/cursos`, { headers })).json()).cursos, []);
    identidad = responsable.cognito_sub;
    await datos.exec("RESET ROLE");
    assert.equal((await datos.query("SELECT id FROM usuarios WHERE id = $1", [alumno.id])).rows.length, 1);
    assert.equal((await datos.query("SELECT rol FROM usuarios_roles WHERE usuario_id = $1", [alumno.id])).rows.length, 2);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await inscribir(curso, alumno.id)).status, 200);
  });

  await t.test("Rechaza participantes, cursos e instituciones inactivos", async () => {
    await datos.exec("RESET ROLE");
    await datos.query("UPDATE usuarios SET activo = false WHERE id = $1", [alumno.id]);
    await datos.exec("SET ROLE lms_aplicacion");
    assert.equal((await inscribir(curso, alumno.id)).status, 409);
    assert.equal((await retirar(curso, alumno.id)).status, 204);
    await datos.exec("RESET ROLE; UPDATE usuarios SET activo = true; UPDATE cursos SET activo = false; SET ROLE lms_aplicacion");
    assert.equal((await inscribir(curso, alumno.id)).status, 409);
    assert.equal((await retirar(curso, alumno.id)).status, 204);
    await datos.exec("RESET ROLE; UPDATE cursos SET activo = true; UPDATE instituciones SET activa = false; SET ROLE lms_aplicacion");
    assert.equal((await inscribir(curso, alumno.id)).status, 403);
    assert.equal((await retirar(curso, alumno.id)).status, 403);
  });
});
