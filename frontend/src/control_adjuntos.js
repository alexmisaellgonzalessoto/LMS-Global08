const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validarCarga(carga, seleccion, archivoId, archivo, ambito = "entregas") {
  const destino = new URL(carga?.url);
  const encabezados = carga?.encabezados;
  if (!["entregas", "cursos"].includes(ambito) || carga.metodo !== "PUT" || !Number.isInteger(carga.vence_en_segundos) || carga.vence_en_segundos < 1 || carga.vence_en_segundos > 300 ||
      destino.protocol !== "https:" || destino.port || destino.username || destino.password || destino.hash ||
      !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.s3\.us-east-2\.amazonaws\.com$/.test(destino.hostname) ||
      destino.pathname !== `/instituciones/${seleccion.institucionId}/${ambito}/${ambito === "cursos" ? seleccion.cursoId : seleccion.entregaId}/archivos/${archivoId}` ||
      destino.searchParams.getAll("X-Amz-Signature").length !== 1 || !/^[a-f0-9]{64}$/i.test(destino.searchParams.get("X-Amz-Signature") || "") ||
      destino.searchParams.getAll("X-Amz-Expires").length !== 1 || destino.searchParams.get("X-Amz-Expires") !== String(carga.vence_en_segundos) ||
      !encabezados || Object.keys(encabezados).length !== 3 || encabezados["Content-Type"] !== (archivo.type || "application/octet-stream") ||
      encabezados["Content-Length"] !== String(archivo.size) || encabezados["If-None-Match"] !== "*") throw new Error("La carga recibida no es valida.");
  return destino.href;
}

export function crearControlAdjuntos({ api, mostrar, descargar = () => {}, solicitar = fetch, alPerderAcceso = () => {}, reloj = Date.now }) {
  let seleccion = null;
  let version = 0;
  let ocupada = false;
  let pendiente = null;
  let archivoPendiente = null;
  let ultimoMensaje = "";
  let archivos = [];
  let agregados = new Set();
  let siguiente = null;
  let cancelacion = null;
  function publicar(mensaje) {
    ultimoMensaje = mensaje;
    mostrar({ activa: seleccion !== null, ocupada, pendiente: pendiente !== null, mensaje, archivos: archivos.map(a => ({ ...a })), siguiente,
      editable: !!seleccion && new Date(seleccion.limite).getTime() > reloj() });
  }
  function limpiar() {
    version++;
    cancelacion?.abort();
    seleccion = null;
    pendiente = null;
    archivoPendiente = null;
    archivos = [];
    agregados = new Set();
    siguiente = null;
    ocupada = false;
    publicar("");
  }
  async function ejecutar(operacion) {
    if (!seleccion || ocupada) return false;
    const intento = version;
    ocupada = true;
    publicar("Procesando los archivos de tu entrega.");
    try {
      await operacion(() => intento === version);
      return intento === version;
    } catch (error) {
      if (intento !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); alPerderAcceso(error.estado); return false; }
      publicar(pendiente ? "No se pudo confirmar la carga. Usa Comprobar carga pendiente antes de volver a subir el archivo."
        : "No se pudo completar la solicitud. Consulta los adjuntos antes de intentar nuevamente.");
      return false;
    } finally {
      if (intento === version) { ocupada = false; publicar(ultimoMensaje); }
    }
  }
  function validarArchivo(a, entregaId = null) {
    if (!a || typeof a.id !== "string" || !uuid.test(a.id) || (entregaId && a.entrega_id !== entregaId) || typeof a.nombre_original !== "string" ||
        !a.nombre_original.trim() || a.nombre_original.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(a.nombre_original) ||
        typeof a.tipo_contenido !== "string" || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(a.tipo_contenido) || a.tipo_contenido.length > 255 ||
        !["pendiente", "disponible"].includes(a.estado) || typeof a.tamano_bytes !== "string" || !/^[1-9][0-9]*$/.test(a.tamano_bytes) || !Number.isSafeInteger(Number(a.tamano_bytes))) throw new Error();
    return { id: a.id, nombre_original: a.nombre_original, tipo_contenido: a.tipo_contenido, estado: a.estado, tamano_bytes: a.tamano_bytes };
  }
  async function consultar(mas = false) {
    return ejecutar(async vigente => {
      const datos = await api.adjuntos(seleccion.cursoId, seleccion.tareaId, { despues: mas ? siguiente : null });
      if (!vigente()) return;
      if (!Array.isArray(datos?.archivos) || datos.archivos.length > 50 || (datos.siguiente !== null && !uuid.test(datos.siguiente))) throw new Error();
      const pagina = datos.archivos.map(a => validarArchivo(a));
      const previos = mas ? archivos : [];
      const todos = [...previos.filter(a => !agregados.has(a.id) || !pagina.some(nuevo => nuevo.id === a.id)), ...pagina];
      if (new Set(todos.map(a => a.id)).size !== todos.length || (datos.siguiente !== null && (datos.siguiente === siguiente && mas || datos.siguiente !== pagina.at(-1)?.id))) throw new Error();
      archivos = todos;
      if (!mas) agregados.clear();
      else for (const a of pagina) agregados.delete(a.id);
      siguiente = datos.siguiente;
      publicar(archivos.length ? "Adjuntos consultados." : "Esta entrega todavia no tiene archivos adjuntos.");
    });
  }
  async function confirmar(vigente) {
    const datos = await api.adjuntos(seleccion.cursoId, seleccion.tareaId, { accion: "confirmacion", archivoId: pendiente });
    if (!vigente()) return;
    const confirmado = validarArchivo(datos?.archivo, seleccion.entregaId);
    if (confirmado.id !== pendiente || confirmado.estado !== "disponible") throw new Error();
    archivos = [...archivos.filter(a => a.id !== confirmado.id), confirmado];
    pendiente = null;
    archivoPendiente = null;
    publicar("Archivo adjuntado y confirmado. Consulta tu entrega para actualizar la fecha registrada.");
  }
  return {
    limpiar, consultar,
    descargar(archivoId) {
      if (!seleccion || !archivos.some(a => a.id === archivoId && a.estado === "disponible")) return Promise.resolve(false);
      return ejecutar(async vigente => {
        const datos = await api.adjuntos(seleccion.cursoId, seleccion.tareaId, { accion: "descarga", archivoId });
        if (!vigente()) return;
        const descarga = datos?.descarga;
        const destino = new URL(descarga?.url);
        if (descarga.metodo !== "GET" || !Number.isInteger(descarga.vence_en_segundos) || descarga.vence_en_segundos < 1 || descarga.vence_en_segundos > 300 ||
            destino.protocol !== "https:" || destino.port || destino.username || destino.password || destino.hash ||
            !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\.s3\.us-east-2\.amazonaws\.com$/.test(destino.hostname) ||
            destino.pathname !== `/instituciones/${seleccion.institucionId}/entregas/${seleccion.entregaId}/archivos/${archivoId}` ||
            destino.searchParams.getAll("X-Amz-Signature").length !== 1 || !/^[a-f0-9]{64}$/i.test(destino.searchParams.get("X-Amz-Signature") || "") ||
            destino.searchParams.getAll("X-Amz-Expires").length !== 1 || destino.searchParams.get("X-Amz-Expires") !== String(descarga.vence_en_segundos)) throw new Error();
        descargar(destino.href);
        publicar("La descarga del adjunto se abrio en tu navegador.");
      });
    },
    abrir(datos) {
      if (!datos || ![datos.cursoId, datos.tareaId, datos.entregaId, datos.institucionId].every(id => typeof id === "string" && uuid.test(id)) || !Number.isFinite(Date.parse(datos.limite))) { limpiar(); return Promise.resolve(false); }
      if (seleccion && ["cursoId", "tareaId", "entregaId", "institucionId"].every(k => seleccion[k] === datos[k])) return Promise.resolve(false);
      limpiar();
      seleccion = { ...datos };
      return consultar();
    },
    comprobar(id = pendiente) {
      if (ocupada || !seleccion || !archivos.some(a => a.id === id && a.estado === "pendiente")) return Promise.resolve(false);
      if (id !== pendiente) archivoPendiente = null;
      pendiente = id;
      return ejecutar(confirmar);
    },
    subir(archivo) {
      const previo = archivos.find(a => a.id === pendiente);
      if (!seleccion || ocupada || !(archivo instanceof Blob) || typeof archivo.name !== "string" || archivo.size < 1 || new Date(seleccion.limite).getTime() <= reloj()) return Promise.resolve(false);
      if (pendiente && archivo !== archivoPendiente && (!previo || previo.nombre_original !== archivo.name || previo.tamano_bytes !== String(archivo.size) || previo.tipo_contenido !== (archivo.type || "application/octet-stream"))) {
        publicar("Selecciona el mismo archivo pendiente para reintentar su carga o comprueba primero su estado.");
        return Promise.resolve(false);
      }
      return ejecutar(async vigente => {
        if (!pendiente) {
        const datos = await api.adjuntos(seleccion.cursoId, seleccion.tareaId, { accion: "registrar", metadatos: {
          nombre_original: archivo.name, tipo_contenido: archivo.type || "application/octet-stream", tamano_bytes: archivo.size
        } });
        if (!vigente()) return;
        const registrado = validarArchivo(datos?.archivo, seleccion.entregaId);
        if (registrado.estado !== "pendiente") throw new Error();
        pendiente = registrado.id;
        archivoPendiente = archivo;
        archivos = [...archivos, registrado];
        agregados.add(registrado.id);
        }
        const respuesta = await api.adjuntos(seleccion.cursoId, seleccion.tareaId, { accion: "carga", archivoId: pendiente });
        if (!vigente()) return;
        const url = validarCarga(respuesta?.carga, seleccion, pendiente, archivo);
        cancelacion = new AbortController();
        const subida = await solicitar(url, { method: "PUT", body: archivo,
          headers: { "Content-Type": archivo.type || "application/octet-stream", "If-None-Match": "*" },
          credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
          signal: AbortSignal.any([cancelacion.signal, AbortSignal.timeout(300000)]) });
        if (!vigente()) return;
        if (!subida.ok && subida.status !== 412) throw new Error();
        await confirmar(vigente);
      });
    }
  };
}
