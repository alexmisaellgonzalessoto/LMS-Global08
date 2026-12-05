const assert = require("node:assert/strict");
const { test } = require("node:test");
const { GetDataEndpointCommand } = require("@aws-sdk/client-kinesis-video");
const { KinesisVideoArchivedMediaClient } = require("@aws-sdk/client-kinesis-video-archived-media");
const { crearReproductorKinesis } = require("../src/reproduccion_kinesis");

const flujo = "arn:aws:kinesisvideo:us-east-2:123456789012:stream/prueba/1700000000000";
const destino = "https://b-prueba.kinesisvideo.us-east-2.amazonaws.com";

test("Solicita una reproduccion LIVE de cinco minutos usando el SDK sin acceder a AWS", async () => {
  const solicitudes = [];
  let destruidos = 0;
  let controlesCerrados = 0;
  const reproductor = crearReproductorKinesis({
    cliente: {
      send: async (comando, opciones) => {
        assert.ok(comando instanceof GetDataEndpointCommand);
        assert.deepEqual(comando.input, { StreamARN: flujo, APIName: "GET_HLS_STREAMING_SESSION_URL" });
        assert.ok(opciones.abortSignal instanceof AbortSignal);
        return { DataEndpoint: destino };
      },
      destroy: () => controlesCerrados++
    },
    crearClienteMedios: endpoint => {
      assert.equal(endpoint, destino);
      const cliente = new KinesisVideoArchivedMediaClient({
        region: "us-east-2", endpoint,
        credentials: { accessKeyId: "PRUEBA", secretAccessKey: "prueba-sin-acceso" },
        requestHandler: {
          handle: async solicitud => {
            solicitudes.push(solicitud);
            const cuerpo = JSON.parse(Buffer.from(solicitud.body).toString("utf8"));
            assert.equal(cuerpo.StreamARN, flujo);
            assert.equal(cuerpo.PlaybackMode, "LIVE");
            assert.equal(cuerpo.Expires, 300);
            assert.deepEqual(cuerpo.HLSFragmentSelector, { FragmentSelectorType: "SERVER_TIMESTAMP" });
            assert.equal(cuerpo.ContainerFormat, "FRAGMENTED_MP4");
            assert.equal(cuerpo.MaxMediaPlaylistFragmentResults, 5);
            return { response: { statusCode: 200, headers: {}, body: Buffer.from(JSON.stringify({ HLSStreamingSessionURL: `${destino}/hls/v1/getHLSMasterPlaylist.m3u8?SessionToken=prueba${solicitudes.length}` })) } };
          },
          destroy: () => destruidos++
        }
      });
      return cliente;
    }
  });
  const primera = await reproductor.reproducir(flujo);
  const segunda = await reproductor.reproducir(flujo);
  assert.notEqual(primera.url, segunda.url);
  assert.equal(primera.formato, "HLS");
  assert.equal(primera.vence_en_segundos, 300);
  assert.equal(solicitudes.length, 2);
  assert.ok(solicitudes.every(solicitud => solicitud.hostname === new URL(destino).hostname && solicitud.path === "/getHLSStreamingSessionURL"));
  assert.equal(destruidos, 2);
  reproductor.cerrar();
  assert.equal(controlesCerrados, 1);
});

test("Rechaza identificadores ajenos a los flujos de Ohio antes de consultar el servicio", async () => {
  let llamadas = 0;
  const reproductor = crearReproductorKinesis({ cliente: { send: async () => { llamadas++; throw new Error("No debe consultar"); } } });
  for (const identificador of [undefined, null, "", "https://ejemplo.invalid", flujo.replace("us-east-2", "us-east-1"), flujo.replace(":stream/", ":channel/"), `${flujo}\n`, `${flujo}/extra`]) {
    await assert.rejects(reproductor.reproducir(identificador), /identificador/);
  }
  assert.equal(llamadas, 0);
});

test("Rechaza destinos inseguros o de otra region antes de crear el cliente de medios", async () => {
  for (const DataEndpoint of [undefined, "http://b-prueba.kinesisvideo.us-east-2.amazonaws.com", "https://localhost", `${destino}.ejemplo.invalid`, destino.replace("us-east-2", "us-east-1"), `${destino}/otra-ruta`, `${destino}?token=privado`, `${destino}:444`, `${destino}#fragmento`, destino.replace("https://", "https://usuario:clave@")]) {
    let creado = false;
    const reproductor = crearReproductorKinesis({ cliente: { send: async () => ({ DataEndpoint }) }, crearClienteMedios: () => { creado = true; } });
    await assert.rejects(reproductor.reproducir(flujo), /destino/);
    assert.equal(creado, false);
  }
});

test("Cierra el cliente de medios cuando falla el servicio o devuelve un enlace incorrecto", async () => {
  for (const respuesta of [undefined, "invalido", "https://ejemplo.invalid/video?token=privado", `${destino}/sin-token`, `${destino}/video?token=privado#fragmento`, new Error("Servicio no disponible")]) {
    let cerrado = false;
    const reproductor = crearReproductorKinesis({
      cliente: { send: async () => ({ DataEndpoint: destino }) },
      crearClienteMedios: () => ({ send: async () => { if (respuesta instanceof Error) throw respuesta; return { HLSStreamingSessionURL: respuesta }; }, destroy: () => { cerrado = true; } })
    });
    await assert.rejects(reproductor.reproducir(flujo));
    assert.equal(cerrado, true);
  }
});
