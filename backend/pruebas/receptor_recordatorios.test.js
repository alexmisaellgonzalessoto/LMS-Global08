const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearAtendedorRecordatorios } = require("../src/receptor_recordatorios");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("El receptor acepta solo la institucion configurada sin permitir cambios de limite ni destinatarios", async () => {
  let aperturas = 0;
  const abrirPool = async () => { aperturas++; throw new Error("No debe conectar"); };
  const atender = crearAtendedorRecordatorios({ institucionId, abrirPool });
  for (const evento of [null, [], {}, { institucion_id: "00000000-0000-4000-8000-000000000002" }, { institucion_id: institucionId, limite: 100 }, { institucion_id: institucionId, destinatario_id: institucionId }]) await assert.rejects(atender(evento), /institucion configurada/);
  for (const configuracion of [{ institucionId: "invalido" }, { institucionId, limite: 0 }, { institucionId, limite: 51 }, { institucionId, limite: "1" }]) await assert.rejects(crearAtendedorRecordatorios({ ...configuracion, abrirPool })({ institucion_id: institucionId }), /configuracion de recordatorios/);
  assert.equal(aperturas, 0);
});

test("Espera la apertura privada, aplica el limite y cierra el pool en cada invocacion", async () => {
  let aperturas = 0;
  let cierres = 0;
  const consultas = [];
  const atender = crearAtendedorRecordatorios({ institucionId, limite: 7, abrirPool: async () => {
    aperturas++;
    return { connect: async () => ({ query: async (sql, parametros) => { consultas.push({ sql, parametros }); return { rows: [] }; }, release: () => {} }), end: async () => { cierres++; } };
  } });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { clases_revisadas: 0, notificaciones_creadas: 0 });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { clases_revisadas: 0, notificaciones_creadas: 0 });
  const busquedas = consultas.filter(consulta => consulta.sql.includes("SELECT c.id FROM clases"));
  assert.equal(busquedas.length, 2);
  assert.ok(busquedas.every(consulta => consulta.parametros[0] === institucionId && consulta.parametros[1] === 7));
  assert.equal(aperturas, 2);
  assert.equal(cierres, 2);
});

test("Propaga el fallo de procesamiento y cierra las conexiones para permitir reintentos", async () => {
  const fallo = new Error("Consulta no disponible");
  let cerrado = false;
  const atender = crearAtendedorRecordatorios({ institucionId, abrirPool: async () => ({ connect: async () => { throw fallo; }, end: async () => { cerrado = true; throw new Error("Fallo secundario de cierre"); } }) });
  await assert.rejects(atender({ institucion_id: institucionId }), error => error === fallo);
  assert.equal(cerrado, true);
});
