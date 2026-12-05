const { KinesisVideoClient, GetDataEndpointCommand } = require("@aws-sdk/client-kinesis-video");
const { KinesisVideoArchivedMediaClient, GetHLSStreamingSessionURLCommand } = require("@aws-sdk/client-kinesis-video-archived-media");

function crearReproductorKinesis({ cliente, crearClienteMedios = endpoint => new KinesisVideoArchivedMediaClient({ region: "us-east-2", endpoint, maxAttempts: 2 }) } = {}) {
  let control = cliente;
  return {
    async reproducir(flujoArn) {
      if (typeof flujoArn !== "string" || flujoArn.length > 1024 ||
          !/^arn:aws:kinesisvideo:us-east-2:[0-9]{12}:stream\/[a-zA-Z0-9_.-]{1,256}\/[0-9]+$/.test(flujoArn) || /[\r\n]/.test(flujoArn)) {
        throw new Error("El identificador del flujo de video no es valido.");
      }
      control ||= new KinesisVideoClient({ region: "us-east-2", maxAttempts: 2 });
      const datos = await control.send(new GetDataEndpointCommand({ StreamARN: flujoArn, APIName: "GET_HLS_STREAMING_SESSION_URL" }), { abortSignal: AbortSignal.timeout(5000) });
      let destino;
      try {
        destino = new URL(datos.DataEndpoint);
      } catch {
        throw new Error("El destino de reproduccion no es valido.");
      }
      if (destino.protocol !== "https:" || destino.username || destino.password || destino.port || destino.pathname !== "/" || destino.search || destino.hash ||
          !/^[a-z0-9-]+\.kinesisvideo\.us-east-2\.amazonaws\.com$/.test(destino.hostname)) {
        throw new Error("El destino de reproduccion no es valido.");
      }
      const medios = crearClienteMedios(destino.origin);
      try {
        const resultado = await medios.send(new GetHLSStreamingSessionURLCommand({
          StreamARN: flujoArn,
          PlaybackMode: "LIVE",
          HLSFragmentSelector: { FragmentSelectorType: "SERVER_TIMESTAMP" },
          ContainerFormat: "FRAGMENTED_MP4",
          Expires: 300,
          MaxMediaPlaylistFragmentResults: 5
        }), { abortSignal: AbortSignal.timeout(5000) });
        let enlace;
        try {
          enlace = new URL(resultado.HLSStreamingSessionURL);
        } catch {
          throw new Error("El enlace de reproduccion no es valido.");
        }
        if (enlace.origin !== destino.origin || enlace.username || enlace.password || enlace.hash || enlace.pathname === "/" || !enlace.search) {
          throw new Error("El enlace de reproduccion no es valido.");
        }
        return { url: enlace.href, formato: "HLS", vence_en_segundos: 300 };
      } finally {
        medios.destroy();
      }
    },
    cerrar() {
      control?.destroy();
    }
  };
}

module.exports = { crearReproductorKinesis };
