const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PGlite } = require("@electric-sql/pglite");
const { conInstitucion } = require("../src/transacciones");

const institucion = "00000000-0000-4000-8000-000000000001";

test("El contexto se elimina al confirmar y al revertir en la misma conexion", async (t) => {
  const datos = new PGlite();
  t.after(() => datos.close());
  let liberaciones = 0;
  const pool = { connect: async () => ({
    query: (sql, parametros) => datos.query(sql, parametros),
    release: () => { liberaciones++; }
  }) };
  await datos.exec("CREATE TABLE comprobacion (valor text)");
  const resultado = await conInstitucion(pool, institucion, async cliente => {
    await cliente.query("INSERT INTO comprobacion VALUES ('confirmado')");
    return (await cliente.query("SELECT current_setting('app.institucion_id') AS id")).rows[0].id;
  });
  assert.equal(resultado, institucion);
  assert.equal((await datos.query("SELECT current_setting('app.institucion_id') AS id")).rows[0].id, "");
  const fallo = new Error("Operacion rechazada");
  await assert.rejects(conInstitucion(pool, institucion, async cliente => {
    await cliente.query("INSERT INTO comprobacion VALUES ('revertido')");
    throw fallo;
  }), error => error === fallo);
  assert.deepEqual((await datos.query("SELECT valor FROM comprobacion")).rows, [{ valor: "confirmado" }]);
  assert.equal((await datos.query("SELECT current_setting('app.institucion_id') AS id")).rows[0].id, "");
  assert.equal(liberaciones, 2);
});

test("Rechaza contextos invalidos antes de obtener una conexion", async () => {
  const pool = { connect: () => { throw new Error("No debe conectarse"); } };
  for (const id of [undefined, "", "institucion", "'; SELECT 1;"]) {
    await assert.rejects(conInstitucion(pool, id, async () => {}), /UUID valido/);
  }
  await assert.rejects(conInstitucion(pool, institucion, null), /funcion/);
});

test("Descarta la conexion si falla la reversion y conserva el error original", async () => {
  const fallo = new Error("Consulta fallida");
  const reversion = new Error("Conexion perdida");
  let descartada;
  const cliente = {
    query: async sql => { if (sql === "ROLLBACK") throw reversion; },
    release: error => { descartada = error; }
  };
  await assert.rejects(conInstitucion({ connect: async () => cliente }, institucion, async () => { throw fallo; }), error => error === fallo);
  assert.equal(descartada, reversion);
});
