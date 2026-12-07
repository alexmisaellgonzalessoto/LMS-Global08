export function crearControlMateriales({ api, mostrar, descargar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let seleccion = null;
  let archivos = [];
  let siguiente = null;
  let iniciada = false;
  let ocupada = false;
  let noDisponible = false;
  let descargando = null;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, archivos: archivos.map(archivo => ({ ...archivo })), siguiente, descargando });
  }

  function denegar(error) {
    if (![401, 403].includes(error?.estado)) return false;
    version++;
    seleccion = null;
    ocupada = false;
    descargando = null;
    archivos = [];
    siguiente = null;
    iniciada = false;
    publicar("error", "No se pudo autorizar el acceso a los materiales.");
    try { alPerderAcceso(error.estado); } catch {}
    return true;
  }

  async function cargar() {
    if (!seleccion || ocupada || noDisponible || (iniciada && siguiente === null)) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Cargando los materiales del curso.");
    try {
      const datos = await api.listarMateriales(seleccion.cursoId, siguiente);
      if (intento !== version) return false;
      if (!Array.isArray(datos?.archivos) || datos.archivos.length > 50 ||
          (datos.siguiente !== null && (typeof datos.siguiente !== "string" || !uuid.test(datos.siguiente)))) throw new Error();
      const vistos = new Set(archivos.map(archivo => archivo.id));
      const pagina = datos.archivos.map(archivo => {
        if (!archivo || typeof archivo.id !== "string" || !uuid.test(archivo.id) ||
            typeof archivo.nombre_original !== "string" || !archivo.nombre_original.trim() || archivo.nombre_original.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(archivo.nombre_original) ||
            typeof archivo.tipo_contenido !== "string" || archivo.tipo_contenido.length > 255 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(archivo.tipo_contenido) ||
            typeof archivo.tamano_bytes !== "string" || !/^[1-9][0-9]*$/.test(archivo.tamano_bytes) || !Number.isSafeInteger(Number(archivo.tamano_bytes)) ||
            !["pendiente", "disponible"].includes(archivo.estado)) throw new Error();
        const id = archivo.id.toLowerCase();
        if (vistos.has(id)) throw new Error();
        vistos.add(id);
        return { id, nombre_original: archivo.nombre_original, tipo_contenido: archivo.tipo_contenido, tamano_bytes: archivo.tamano_bytes, estado: archivo.estado };
      });
      const nuevoCursor = datos.siguiente?.toLowerCase() ?? null;
      if (nuevoCursor !== null && (!pagina.length || nuevoCursor !== pagina.at(-1).id)) throw new Error();
      archivos = [...archivos, ...pagina];
      siguiente = nuevoCursor;
      iniciada = true;
      publicar(archivos.length ? "lista" : "vacia", archivos.length ? "Materiales actualizados." : "Este curso todav�a no tiene materiales disponibles para tu cuenta.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      if (denegar(error)) return false;
      noDisponible = error?.estado === 404;
      if (noDisponible) { archivos = []; siguiente = null; }
      publicar(noDisponible ? "no_disponible" : "error", noDisponible
        ? "El curso ya no est� disponible para tu cuenta."
        : "No se pudieron cargar los materiales. Int�ntalo nuevamente.");
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }

  async function prepararDescarga(archivoId) {
    if (!seleccion || descargando !== null || !archivos.some(archivo => archivo.id === archivoId && archivo.estado === "disponible")) return false;
    descargando = archivoId;
    const intento = version;
    publicar("descargando", "Preparando la descarga del material.");
    try {
      const datos = await api.descargarMaterial(seleccion.cursoId, archivoId);
      if (intento !== version) return false;
      const descarga = datos?.descarga;
      const destino = new URL(descarga?.url);
      const ruta = `/instituciones/${seleccion.institucionId}/cursos/${seleccion.cursoId}/archivos/${archivoId}`;
      if (descarga.metodo !== "GET" || !Number.isInteger(descarga.vence_en_segundos) || descarga.vence_en_segundos < 1 || descarga.vence_en_segundos > 300 ||
          destino.protocol !== "https:" || destino.port || destino.username || destino.password || destino.hash || destino.pathname !== ruta ||
          !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.s3\.us-east-2\.amazonaws\.com$/.test(destino.hostname) ||
          destino.searchParams.getAll("X-Amz-Signature").length !== 1 || !/^[a-f0-9]{64}$/i.test(destino.searchParams.get("X-Amz-Signature") || "") ||
          destino.searchParams.getAll("X-Amz-Expires").length !== 1 || destino.searchParams.get("X-Amz-Expires") !== String(descarga.vence_en_segundos)) throw new Error();
      descargar(destino.href);
      descargando = null;
      publicar("lista", "La descarga se abri� en tu navegador.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      descargando = null;
      if (!denegar(error)) publicar("error_descarga", error?.estado === 404
        ? "El material ya no est� disponible para descargar."
        : "No se pudo preparar la descarga. Int�ntalo nuevamente.");
      return false;
    } finally {
      if (intento === version) descargando = null;
    }
  }

  return {
    abrir(cursoId, institucionId) {
      if (![cursoId, institucionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.resolve(false);
      if (seleccion?.cursoId === cursoId.toLowerCase() && seleccion.institucionId === institucionId.toLowerCase()) return Promise.resolve(true);
      version++;
      seleccion = { cursoId: cursoId.toLowerCase(), institucionId: institucionId.toLowerCase() };
      archivos = [];
      siguiente = descargando = null;
      iniciada = ocupada = noDisponible = false;
      return cargar();
    },
    cargar,
    descargar: prepararDescarga,
    limpiar() {
      version++;
      seleccion = null;
      archivos = [];
      siguiente = descargando = null;
      iniciada = ocupada = noDisponible = false;
      publicar("inactiva", "");
    }
  };
}
