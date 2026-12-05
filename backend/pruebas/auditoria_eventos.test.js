const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { crearAuditorEventos } = require("../src/auditoria_eventos");

const cuentaId = "123456789012";
const evento = {
  version: "0", account: cuentaId, region: "us-east-2", source: "lms.tareas", "detail-type": "tarea_publicada",
  id: "00000000-0000-4000-8000-000000000099", time: "2026-12-05T15:00:00-05:00",
  detail: { institucion_id: "00000000-0000-4000-8000-000000000001", evento_id: "00000000-0000-4000-8000-000000000002", tarea_id: "00000000-0000-4000-8000-000000000003" }
};

test("Registra un JSON limitado a identificadores y fechas sin copiar campos privados", async () => {
  const lineas = [];
  const auditor = crearAuditorEventos({ cuentaId, escribir: linea => lineas.push(linea), reloj: () => new Date("2026-12-05T20:01:00Z") });
  assert.deepEqual(await auditor.recibir({ ...evento, authorization: "Bearer privado", correo: "privado@prueba.invalid", mensaje: "Contenido privado" }), { registrado: true });
  assert.equal(lineas.length, 1);
  assert.deepEqual(JSON.parse(lineas[0]), {
    accion: "tarea_publicada", evento_id: evento.detail.evento_id, transporte_id: evento.id,
    institucion_id: evento.detail.institucion_id, tarea_id: evento.detail.tarea_id,
    fecha_evento: "2026-12-05T20:00:00.000Z", registrado_en: "2026-12-05T20:01:00.000Z"
  });
  assert.ok(!lineas[0].includes("privado"));
});

test("Rechaza configuraciones y eventos incorrectos antes de escribir registros", async () => {
  const lineas = [];
  const escribir = linea => lineas.push(linea);
  for (const cuenta of [null, "", "123"]) await assert.rejects(crearAuditorEventos({ cuentaId: cuenta, escribir }).recibir(evento), /cuenta/);
  const auditor = crearAuditorEventos({ cuentaId, escribir });
  for (const entrada of [null, [], {}, { ...evento, version: "1" }, { ...evento, account: "999999999999" }, { ...evento, region: "us-east-1" }, { ...evento, source: "otro.origen" }, { ...evento, "detail-type": "otra_accion" }, { ...evento, id: "invalido\nregistro falso" }, { ...evento, time: undefined }, { ...evento, time: "2026-02-30T00:00:00Z" }, { ...evento, detail: JSON.stringify(evento.detail) }, { ...evento, detail: { ...evento.detail, tarea_id: "invalido" } }, { ...evento, detail: { ...evento.detail, evento_id: "invalido" } }, { ...evento, detail: { ...evento.detail, institucion_id: "invalido" } }, { ...evento, detail: { ...evento.detail, mensaje: "Contenido privado" } }]) await assert.rejects(auditor.recibir(entrada), /evento de auditoria/);
  assert.deepEqual(lineas, []);
});

test("Un reintento conserva el identificador original y distingue el transporte", async () => {
  const lineas = [];
  const auditor = crearAuditorEventos({ cuentaId, escribir: linea => lineas.push(JSON.parse(linea)) });
  await auditor.recibir(evento);
  await auditor.recibir({ ...evento, id: "00000000-0000-4000-8000-000000000098" });
  assert.equal(lineas[0].evento_id, lineas[1].evento_id);
  assert.notEqual(lineas[0].transporte_id, lineas[1].transporte_id);
});

test("No confirma el registro si falla la escritura y permite reintentar", async () => {
  let intentos = 0;
  const auditor = crearAuditorEventos({ cuentaId, escribir: async () => { intentos++; if (intentos === 1) throw new Error("Registro no disponible"); } });
  await assert.rejects(auditor.recibir(evento), /Registro no disponible/);
  assert.deepEqual(await auditor.recibir(evento), { registrado: true });
  const sinFecha = crearAuditorEventos({ cuentaId, escribir: () => { throw new Error("No debe escribir"); }, reloj: () => new Date("invalido") });
  await assert.rejects(sinFecha.recibir(evento), /fecha del registro/);
});

test("El receptor exportado emite una sola linea JSON sin variables del entorno", () => {
  const programa = "require(process.argv[1]).atenderEvento(JSON.parse(process.argv[2])).catch(() => { process.exitCode = 1; });";
  const resultado = spawnSync(process.execPath, ["-e", programa, path.join(__dirname, "../src/auditoria_eventos.js"), JSON.stringify(evento)], { env: { ...process.env, AWS_ACCOUNT_ID: cuentaId, PGPASSWORD: "clave-privada-de-prueba" }, encoding: "utf8" });
  assert.equal(resultado.status, 0);
  assert.equal(resultado.stderr, "");
  const lineas = resultado.stdout.trim().split(/\r?\n/);
  assert.equal(lineas.length, 1);
  assert.equal(JSON.parse(lineas[0]).evento_id, evento.detail.evento_id);
  assert.ok(!resultado.stdout.includes("clave-privada"));
});
