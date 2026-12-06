const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { test } = require("node:test");
const { unzipSync, strFromU8 } = require("fflate");
const { empaquetarLambdas } = require("../herramientas/empaquetar_lambdas");

test("Los ZIP de Lambda contienen los receptores y sus dependencias sin archivos privados", async t => {
  const destino = await fs.mkdtemp(path.join(os.tmpdir(), "lms-lambdas-"));
  const creados = [];
  t.after(async () => {
    for (const archivo of creados) await fs.unlink(archivo);
    await fs.rmdir(destino);
  });
  const paquetes = await empaquetarLambdas({ destino });
  for (const paquete of paquetes) creados.push(paquete.ruta);
  assert.deepEqual(paquetes.map(paquete => paquete.nombre), ["auditoria", "avisos_tareas", "recordatorios", "notificaciones", "eventos_tareas", "archivos"]);
  for (const paquete of paquetes) {
    assert.equal(paquete.controlador, "index.atenderEvento");
    assert.match(paquete.sha256, /^[0-9a-f]{64}$/);
    const archivos = unzipSync(await fs.readFile(paquete.ruta));
    assert.ok(archivos["index.js"]);
    assert.ok(Object.keys(archivos).every(nombre => ["index.js", "index.js.LEGAL.txt"].includes(nombre)));
    assert.ok(!Object.keys(archivos).some(nombre => /env|credentials|tfstate|pruebas|migraciones|node_modules/.test(nombre)));
    const codigo = strFromU8(archivos["index.js"]);
    assert.ok(codigo.length > 100);
    assert.ok(!codigo.includes("sourceMappingURL"));
    const extraido = path.join(destino, `${paquete.nombre}.cjs`);
    await fs.writeFile(extraido, archivos["index.js"]);
    creados.push(extraido);
    const programa = "const modulo=require(process.argv[1]); if(typeof modulo.atenderEvento!=='function')process.exit(2); modulo.atenderEvento({}).then(()=>{process.exitCode=3;},()=>{});";
    const resultado = spawnSync(process.execPath, ["-e", programa, extraido], {
      cwd: destino,
      env: { ...process.env, AWS_ACCOUNT_ID: "123456789012", PG_FORCE_NATIVE: "", NODE_PATH: "", PGPASSWORD: "clave-privada-de-prueba" },
      encoding: "utf8"
    });
    assert.equal(resultado.status, 0, resultado.stderr);
    assert.equal(resultado.stdout, "");
    assert.ok(!codigo.includes("clave-privada-de-prueba"));
  }
  const repetidos = await empaquetarLambdas({ destino });
  assert.deepEqual(repetidos.map(paquete => paquete.sha256), paquetes.map(paquete => paquete.sha256));
});
