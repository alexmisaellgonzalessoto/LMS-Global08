const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearAtendedorEventosTareas } = require("../src/receptor_eventos_tareas");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("Rechaza otra institucion y cambios de limite o destino antes de abrir recursos", async () => {
  let aperturas = 0;
  const abrir = () => { aperturas++; throw new Error("No debe abrir"); };
  const atender = crearAtendedorEventosTareas({ institucionId, abrirPool: abrir, crearEmisor: abrir });
  for (const evento of [null, [], {}, { institucion_id: "00000000-0000-4000-8000-000000000002" }, { institucion_id: institucionId, limite: 1 }, { institucion_id: institucionId, tema_arn: "otro" }]) await assert.rejects(atender(evento), /institucion configurada/);
  for (const configuracion of [{ institucionId: "invalido" }, { institucionId, limite: 0 }, { institucionId, limite: 11 }, { institucionId, limite: "1" }]) await assert.rejects(crearAtendedorEventosTareas({ ...configuracion, abrirPool: abrir, crearEmisor: abrir })({ institucion_id: institucionId }), /configuracion de eventos de tareas/);
  assert.equal(aperturas, 0);
});

test("Espera el pool privado y renueva y cierra los recursos en cada invocacion", async () => {
  let aperturas = 0;
  let poolsCerrados = 0;
  let emisoresCerrados = 0;
  let busquedas = 0;
  const atender = crearAtendedorEventosTareas({
    institucionId,
    abrirPool: async () => {
      aperturas++;
      return {
        connect: async () => ({
          query: async (sql, parametros) => {
            if (sql.includes("FROM eventos_tareas_publicadas e")) {
              busquedas++;
              assert.deepEqual(parametros, [institucionId]);
            }
            return { rows: [] };
          },
          release: () => {}
        }),
        end: async () => { poolsCerrados++; }
      };
    },
    crearEmisor: () => ({
      enviarTareaPublicada: async () => { throw new Error("No debe enviar sin pendientes"); },
      cerrar: async () => { emisoresCerrados++; }
    })
  });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { enviados: 0 });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { enviados: 0 });
  assert.equal(aperturas, 2);
  assert.equal(busquedas, 2);
  assert.equal(poolsCerrados, 2);
  assert.equal(emisoresCerrados, 2);
});

test("Conserva el fallo original y cierra EventBridge si falla la apertura asincrona", async () => {
  const fallo = new Error("Secreto no disponible");
  let cerrado = false;
  const atender = crearAtendedorEventosTareas({
    institucionId,
    abrirPool: async () => { throw fallo; },
    crearEmisor: () => ({ cerrar: async () => { cerrado = true; throw new Error("Fallo secundario"); } })
  });
  await assert.rejects(atender({ institucion_id: institucionId }), error => error === fallo);
  assert.equal(cerrado, true);
});
