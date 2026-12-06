const assert = require("node:assert/strict");
const { test } = require("node:test");
const { crearAtendedorArchivos } = require("../src/receptor_archivos");

const bucket = "materiales-prueba";
const id = "00000000-0000-4000-8000-000000000001";
function registro(tipo = "cursos") {
  return {
    eventSource: "aws:s3", awsRegion: "us-east-2", eventVersion: "2.1", eventName: "ObjectCreated:Put",
    s3: { bucket: { name: bucket, arn: `arn:aws:s3:::${bucket}` }, object: {
      key: `instituciones/${id}/${tipo}/${id}/archivos/${id}`, size: 2048, sequencer: "A1"
    } }
  };
}

test("Acepta la prueba de S3 sin abrir conexiones ni procesar archivos", async () => {
  let operaciones = 0;
  const impedir = () => { operaciones++; throw new Error("No debe acceder a servicios"); };
  const atender = crearAtendedorArchivos({
    bucket, abrirPool: impedir, crearCargas: impedir,
    procesarMaterial: impedir, procesarAdjunto: impedir
  });
  assert.deepEqual(await atender({
    Service: "Amazon S3", Event: "s3:TestEvent", Bucket: bucket,
    Time: "2026-12-06T00:00:00.000Z", RequestId: "prueba", HostId: "prueba"
  }), { disponibles: 0, ya_disponibles: 0, ignorados: 0 });
  assert.equal(operaciones, 0);
});

test("Rechaza pruebas ajenas, ambiguas y configuraciones de almacenamiento invalidas", async () => {
  let operaciones = 0;
  const impedir = () => { operaciones++; throw new Error("No debe acceder a servicios"); };
  const atender = crearAtendedorArchivos({ bucket, abrirPool: impedir, crearCargas: impedir });
  const prueba = { Service: "Amazon S3", Event: "s3:TestEvent", Bucket: bucket };
  for (const cambio of [{ Service: "otro" }, { Bucket: "otro-bucket" }, { Records: [registro()] }]) {
    await assert.rejects(atender({ ...prueba, ...cambio }), /evento de prueba/);
  }
  for (const configurado of ["", "BUCKET", "lms-terraform-state-grupo8"]) {
    const invalido = crearAtendedorArchivos({ bucket: configurado, abrirPool: impedir, crearCargas: impedir });
    await assert.rejects(invalido({ ...prueba, Bucket: configurado }), /no esta configurado/);
  }
  assert.equal(operaciones, 0);
});

test("Valida todo el lote antes de abrir conexiones o crear clientes", async () => {
  let aperturas = 0;
  const abrir = () => { aperturas++; throw new Error("No debe abrir"); };
  const atender = crearAtendedorArchivos({ bucket, abrirPool: abrir, crearCargas: abrir });
  const invalido = registro();
  invalido.awsRegion = "us-east-1";
  await assert.rejects(atender({ Records: [registro(), invalido] }), /carga valida/);
  assert.equal(aperturas, 0);
});

test("Enruta materiales y entregas, resume resultados y renueva los recursos por invocacion", async () => {
  let aperturas = 0;
  let cierresPool = 0;
  let cierresS3 = 0;
  let comprobados = 0;
  const rutas = [];
  const pool = { end: async () => { cierresPool++; } };
  const atender = crearAtendedorArchivos({
    bucket,
    abrirPool: async () => { aperturas++; return pool; },
    crearCargas: opciones => {
      assert.deepEqual(opciones, { bucket });
      return { comprobar: async () => { comprobados++; return true; }, cerrar: () => { cierresS3++; } };
    },
    procesarMaterial: async (conexion, archivo, comprobar) => {
      assert.equal(conexion, pool);
      rutas.push(archivo.tipo_recurso);
      assert.equal(await comprobar({ clave_objeto: archivo.clave_objeto }), true);
      return { estado: "disponible" };
    },
    procesarAdjunto: async (conexion, archivo) => {
      assert.equal(conexion, pool);
      rutas.push(archivo.tipo_recurso);
      return { estado: "ya_disponible" };
    }
  });
  for (let indice = 0; indice < 2; indice++) {
    assert.deepEqual(await atender({ Records: [registro(), registro("entregas")] }), { disponibles: 1, ya_disponibles: 1, ignorados: 0 });
  }
  assert.deepEqual(rutas, ["cursos", "entregas", "cursos", "entregas"]);
  assert.equal(aperturas, 2);
  assert.equal(cierresPool, 2);
  assert.equal(cierresS3, 2);
  assert.equal(comprobados, 2);
});

test("Conserva el fallo original, detiene el lote e intenta ambos cierres", async () => {
  const fallo = new Error("S3 no disponible");
  let cerrados = 0;
  let procesados = 0;
  const atender = crearAtendedorArchivos({
    bucket,
    abrirPool: async () => ({ end: async () => { cerrados++; throw new Error("Fallo secundario"); } }),
    crearCargas: () => ({ cerrar: async () => { cerrados++; } }),
    procesarMaterial: async () => { procesados++; throw fallo; }
  });
  await assert.rejects(atender({ Records: [registro(), registro()] }), error => error === fallo);
  assert.equal(cerrados, 2);
  assert.equal(procesados, 1);
});

test("Cierra S3 si falla la apertura privada y propaga fallos de cierre", async () => {
  let cerrado = false;
  const fallo = new Error("Secreto no disponible");
  const atender = crearAtendedorArchivos({
    bucket, abrirPool: async () => { throw fallo; },
    crearCargas: () => ({ cerrar: () => { cerrado = true; } })
  });
  await assert.rejects(atender({ Records: [registro()] }), error => error === fallo);
  assert.equal(cerrado, true);
  const falloCierre = new Error("No se pudo cerrar");
  const otro = crearAtendedorArchivos({
    bucket, abrirPool: async () => ({ end: async () => { throw falloCierre; } }),
    crearCargas: () => ({ cerrar: () => {} }), procesarMaterial: async () => ({ estado: "ignorado" })
  });
  await assert.rejects(otro({ Records: [registro()] }), error => error === falloCierre);
});
