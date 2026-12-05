const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearAtendedorNotificaciones } = require("../src/receptor_notificaciones");

const institucionId = "00000000-0000-4000-8000-000000000001";

test("Rechaza otra institucion y cambios de limite o destino antes de abrir recursos", async () => {
  let aperturas = 0;
  const abrir = () => { aperturas++; throw new Error("No debe abrir"); };
  const atender = crearAtendedorNotificaciones({ institucionId, abrirPool: abrir, crearPublicador: abrir });
  for (const evento of [null, [], {}, { institucion_id: "00000000-0000-4000-8000-000000000002" }, { institucion_id: institucionId, limite: 1 }, { institucion_id: institucionId, tema_arn: "otro" }]) await assert.rejects(atender(evento), /institucion configurada/);
  for (const configuracion of [{ institucionId: "invalido" }, { institucionId, limite: 0 }, { institucionId, limite: 11 }, { institucionId, limite: "1" }]) await assert.rejects(crearAtendedorNotificaciones({ ...configuracion, abrirPool: abrir, crearPublicador: abrir })({ institucion_id: institucionId }), /configuracion de notificaciones/);
  assert.equal(aperturas, 0);
});

test("Espera el pool privado y renueva y cierra los recursos en cada invocacion", async () => {
  let aperturas = 0;
  let poolsCerrados = 0;
  let publicadoresCerrados = 0;
  let busquedas = 0;
  const atender = crearAtendedorNotificaciones({
    institucionId,
    abrirPool: async () => {
      aperturas++;
      return {
        connect: async () => ({
          query: async (sql, parametros) => {
            if (sql.includes("FROM notificaciones n")) {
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
    crearPublicador: () => ({
      enviar: async () => { throw new Error("No debe enviar sin pendientes"); },
      cerrar: async () => { publicadoresCerrados++; }
    })
  });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { enviadas: 0 });
  assert.deepEqual(await atender({ institucion_id: institucionId }), { enviadas: 0 });
  assert.equal(aperturas, 2);
  assert.equal(busquedas, 2);
  assert.equal(poolsCerrados, 2);
  assert.equal(publicadoresCerrados, 2);
});

test("Conserva el fallo original y cierra SNS si falla la apertura asincrona", async () => {
  const fallo = new Error("Secreto no disponible");
  let cerrado = false;
  const atender = crearAtendedorNotificaciones({
    institucionId,
    abrirPool: async () => { throw fallo; },
    crearPublicador: () => ({ cerrar: async () => { cerrado = true; throw new Error("Fallo secundario"); } })
  });
  await assert.rejects(atender({ institucion_id: institucionId }), error => error === fallo);
  assert.equal(cerrado, true);
});
