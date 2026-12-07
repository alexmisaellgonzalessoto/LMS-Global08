export function crearReproductorClase({ api, video, mostrar, alPerderAcceso = () => {},
  cargarHls = () => import("https://cdn.jsdelivr.net/npm/hls.js@1.6.19/dist/hls.min.mjs"),
  programar = setTimeout, cancelar = clearTimeout }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  let seleccion = null;
  let version = 0;
  let hls = null;
  let temporizador = null;
  let ocupada = false;
  function detener() {
    version++;
    if (temporizador !== null) cancelar(temporizador);
    temporizador = null;
    hls?.destroy();
    hls = null;
    video.pause();
    video.removeAttribute("src");
    video.load();
    ocupada = false;
  }
  function publicar(estado, mensaje) { mostrar({ estado, mensaje, disponible: seleccion !== null }); }
  function fallar(actual, mensaje) {
    if (actual !== version) return;
    detener();
    publicar("error", mensaje);
  }
  video.addEventListener("error", () => { if (seleccion && (hls || video.getAttribute("src"))) fallar(version, "La reproduccion se interrumpio. Puedes solicitar un enlace nuevo."); });
  return {
    seleccionar(cursoId, claseId, enCurso) {
      detener();
      seleccion = enCurso === true && uuid(cursoId) && uuid(claseId) ? { cursoId, claseId } : null;
      publicar("lista", seleccion ? "Pulsa Ver clase en vivo para preparar el video." : "");
    },
    limpiar() { detener(); seleccion = null; publicar("inactiva", ""); },
    async reproducir() {
      if (!seleccion || ocupada) return false;
      detener();
      const actual = version;
      ocupada = true;
      publicar("cargando", "Preparando la reproduccion de la clase.");
      try {
        const enlace = await api.reproducirSesion(seleccion.cursoId, seleccion.claseId);
        if (actual !== version) return false;
        const destino = new URL(enlace?.url);
        if (enlace.formato !== "HLS" || !Number.isInteger(enlace.vence_en_segundos) || enlace.vence_en_segundos < 1 || enlace.vence_en_segundos > 300 ||
            destino.protocol !== "https:" || destino.port || destino.username || destino.password || destino.hash ||
            !/^[a-z0-9-]+\.kinesisvideo\.us-east-2\.amazonaws\.com$/.test(destino.hostname) ||
            destino.pathname !== "/hls/v1/getHLSMasterPlaylist.m3u8" || destino.searchParams.getAll("SessionToken").length !== 1 || !destino.searchParams.get("SessionToken")) throw new Error();
        temporizador = programar(() => {
          if (actual !== version) return;
          detener();
          publicar("vencida", "El enlace de video vencio. Pulsa Ver clase en vivo para renovarlo.");
        }, enlace.vence_en_segundos * 1000);
        let Hls = null;
        try { Hls = (await cargarHls()).default; } catch {}
        if (actual !== version) return false;
        if (Hls?.isSupported()) {
          hls = new Hls({ enableWorker: false, debug: false, xhrSetup: xhr => { xhr.withCredentials = false; } });
          hls.on(Hls.Events.ERROR, (_evento, datos) => { if (datos?.fatal) fallar(actual, "La transmision se interrumpio. Solicita un enlace nuevo."); });
          hls.loadSource(destino.href);
          hls.attachMedia(video);
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = destino.href;
        } else throw new Error();
        publicar("lista", "Video preparado. Usa los controles para reproducir la clase.");
        return true;
      } catch (error) {
        if (actual !== version) return false;
        detener();
        if ([401, 403].includes(error?.estado)) {
          seleccion = null;
          publicar("error", "No se pudo autorizar la reproduccion.");
          try { alPerderAcceso(error.estado); } catch {}
        } else publicar("error", [404, 409].includes(error?.estado)
          ? "La transmision no esta disponible. Actualiza el estado de la sesion."
          : "No se pudo preparar el video. Intentalo nuevamente o comprueba la compatibilidad de tu navegador.");
        return false;
      } finally { if (actual === version) ocupada = false; }
    }
  };
}
