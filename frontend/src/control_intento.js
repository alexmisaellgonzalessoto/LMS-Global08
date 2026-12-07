export function crearControlIntento({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let seleccion = null;
  let intento = null;
  let preguntas = [];
  let siguiente = null;
  let consultada = false;
  let ocupada = false;
  let bloqueada = false;
  let version = 0;
  let borradores = new Map();
  let incierta = false;
  let ultimaVista = { estado: "inactiva", mensaje: "" };
  function publicar(estado, mensaje) {
    ultimaVista = { estado, mensaje };
    mostrar({ activa: seleccion !== null, titulo: seleccion?.titulo || "", estado, mensaje,
      intento: intento ? { ...intento } : null, preguntas: preguntas.map(p => ({ ...p, opciones: p.opciones.map(o => ({ ...o })) })),
      siguiente, puedeRetomar: !!seleccion && !ocupada && !bloqueada && !intento?.finalizado_en,
      editable: !!intento && !intento.finalizado_en && !ocupada && !bloqueada && !incierta,
      borradores: Object.fromEntries(borradores),
      sinResponder: preguntas.filter(p => p.opcion_seleccionada_id === null).length,
      puedeFinalizar: !!intento && !intento.finalizado_en && consultada && siguiente === null && preguntas.length > 0 &&
        !ocupada && !bloqueada && !incierta && borradores.size === 0 });
  }
  function limpiar() {
    version++;
    seleccion = intento = null;
    preguntas = [];
    siguiente = null;
    consultada = ocupada = bloqueada = false;
    borradores = new Map();
    incierta = false;
    publicar("inactiva", "");
  }
  async function ejecutar(operacion) {
    if (!seleccion || ocupada || bloqueada) return false;
    ocupada = true;
    const actual = version;
    publicar("cargando", "Consultando tu intento de evaluacion.");
    try {
      await operacion(() => actual === version);
      return actual === version;
    } catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) {
        limpiar();
        try { alPerderAcceso(error.estado); } catch {}
        return false;
      }
      bloqueada = [404, 409].includes(error?.estado);
      publicar(bloqueada ? "no_disponible" : "error", bloqueada
        ? "El intento no esta disponible. Comprueba el horario de la evaluacion o consulta tu resultado."
        : "No se pudo confirmar la consulta. Puedes retomar el intento o volver a consultar las preguntas.");
      return false;
    } finally {
      if (actual === version) { ocupada = false; publicar(ultimaVista.estado, ultimaVista.mensaje); }
    }
  }
  async function obtenerPreguntas(vigente, cursor) {
    const datos = await api.consultarPreguntasIntento(seleccion.cursoId, seleccion.evaluacionId, cursor);
    if (!vigente()) return;
    if (!Array.isArray(datos?.preguntas) || datos.preguntas.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
    const previas = cursor === null ? [] : preguntas;
    const ids = new Set(previas.map(p => p.id));
    const opcionesVistas = new Set(previas.flatMap(p => p.opciones.map(o => o.id)));
    let orden = previas.at(-1)?.orden || 0;
    const pagina = datos.preguntas.map(p => {
      if (!p || !uuid(p.id) || ids.has(p.id) || typeof p.enunciado !== "string" || !p.enunciado.trim() || p.enunciado.length > 4000 ||
          !Number.isInteger(p.orden) || p.orden <= orden || p.orden > 2147483647 || typeof p.puntaje !== "number" || !Number.isFinite(p.puntaje) || p.puntaje <= 0 || p.puntaje > 99999.99 || Number(p.puntaje.toFixed(2)) !== p.puntaje ||
          !Array.isArray(p.opciones) || p.opciones.length < 2 || p.opciones.length > 6) throw new Error();
      ids.add(p.id);
      orden = p.orden;
      let ordenOpcion = 0;
      const opciones = p.opciones.map(o => {
        if (!o || !uuid(o.id) || opcionesVistas.has(o.id) || !Number.isInteger(o.orden) || o.orden <= ordenOpcion ||
            typeof o.texto !== "string" || !o.texto.trim() || o.texto.length > 2000) throw new Error();
        opcionesVistas.add(o.id);
        ordenOpcion = o.orden;
        return { id: o.id, texto: o.texto, orden: o.orden };
      });
      if (p.opcion_seleccionada_id !== null && !opciones.some(o => o.id === p.opcion_seleccionada_id)) throw new Error();
      return { id: p.id, enunciado: p.enunciado, orden: p.orden, puntaje: p.puntaje, opcion_seleccionada_id: p.opcion_seleccionada_id, opciones };
    });
    if (datos.siguiente !== null && (datos.siguiente !== pagina.at(-1)?.id || datos.siguiente === cursor)) throw new Error();
    preguntas = [...previas, ...pagina];
    for (const p of pagina) if (borradores.get(p.id) === p.opcion_seleccionada_id) borradores.delete(p.id);
    siguiente = datos.siguiente;
    consultada = true;
    if (siguiente === null) incierta = false;
    publicar(preguntas.length ? "lista" : "vacia", preguntas.length ? "Preguntas del intento consultadas." : "No hay preguntas disponibles en este intento.");
  }
  async function retomar() {
    return ejecutar(async vigente => {
      const datos = await api.iniciarIntento(seleccion.cursoId, seleccion.evaluacionId);
      if (!vigente()) return;
      const r = datos?.intento;
      if (!r || !uuid(r.id) || r.evaluacion_id !== seleccion.evaluacionId || !fecha(r.iniciado_en) ||
          (r.finalizado_en !== null && (!fecha(r.finalizado_en) || Date.parse(r.finalizado_en) < Date.parse(r.iniciado_en)))) throw new Error();
      intento = { id: r.id, iniciado_en: r.iniciado_en, finalizado_en: r.finalizado_en };
      preguntas = [];
      siguiente = null;
      consultada = false;
      if (intento.finalizado_en) { borradores.clear(); incierta = false; publicar("finalizada", "Este intento ya fue finalizado. Consulta el resultado cuando cierre la evaluacion."); return; }
      await obtenerPreguntas(vigente, null);
    });
  }
  return {
    limpiar, retomar,
    editar(preguntaId, opcionId) {
      const pregunta = preguntas.find(p => p.id === preguntaId);
      if (!intento || intento.finalizado_en || ocupada || bloqueada || incierta || !pregunta?.opciones.some(o => o.id === opcionId)) return false;
      if (pregunta.opcion_seleccionada_id === opcionId) borradores.delete(preguntaId);
      else borradores.set(preguntaId, opcionId);
      publicar("lista", borradores.size ? "Tienes respuestas seleccionadas sin guardar." : "Todas las selecciones estan guardadas.");
      return true;
    },
    guardar(preguntaId) {
      const opcionId = borradores.get(preguntaId);
      if (!intento || intento.finalizado_en || incierta || !opcionId) return Promise.resolve(false);
      return ejecutar(async vigente => {
        incierta = true;
        const datos = await api.guardarRespuesta(seleccion.cursoId, seleccion.evaluacionId, preguntaId, opcionId);
        if (!vigente()) return;
        const r = datos?.respuesta;
        if (!r || r.pregunta_id !== preguntaId || r.opcion_id !== opcionId || !fecha(r.respondida_en)) throw new Error();
        preguntas = preguntas.map(p => p.id === preguntaId ? { ...p, opcion_seleccionada_id: opcionId } : p);
        borradores.delete(preguntaId);
        incierta = false;
        publicar("lista", "Respuesta guardada y confirmada.");
      });
    },
    finalizar(confirmada = false) {
      if (confirmada !== true || !intento || intento.finalizado_en || incierta || !consultada || siguiente !== null || !preguntas.length || borradores.size) return Promise.resolve(false);
      return ejecutar(async vigente => {
        incierta = true;
        const datos = await api.finalizarIntento(seleccion.cursoId, seleccion.evaluacionId);
        if (!vigente()) return;
        const r = datos?.intento;
        if (!r || r.id !== intento.id || r.evaluacion_id !== seleccion.evaluacionId || r.iniciado_en !== intento.iniciado_en ||
            !fecha(r.finalizado_en) || Date.parse(r.finalizado_en) < Date.parse(r.iniciado_en)) throw new Error();
        intento = { ...intento, finalizado_en: r.finalizado_en };
        incierta = false;
        publicar("finalizada", "Intento finalizado. Ya no puedes cambiar las respuestas. El resultado estara disponible al cerrar la evaluacion.");
      });
    },
    cargar() {
      if (!intento || intento.finalizado_en || consultada && siguiente === null) return Promise.resolve(false);
      return ejecutar(vigente => obtenerPreguntas(vigente, siguiente));
    },
    abrir(cursoId, evaluacion) {
      if (!uuid(cursoId) || !uuid(evaluacion?.id) || evaluacion.publicada !== true || typeof evaluacion.titulo !== "string" ||
          !evaluacion.titulo.trim() || evaluacion.titulo.length > 200) { limpiar(); return Promise.resolve(false); }
      if (ocupada && seleccion?.cursoId === cursoId && seleccion.evaluacionId === evaluacion.id) return Promise.resolve(false);
      limpiar();
      seleccion = { cursoId, evaluacionId: evaluacion.id, titulo: evaluacion.titulo };
      return retomar();
    }
  };
}
