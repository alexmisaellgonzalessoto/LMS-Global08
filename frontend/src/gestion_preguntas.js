export function crearGestionPreguntas({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {}, reloj = Date.now }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const vacio = () => ({ enunciado: "", orden: "1", puntaje: "1", opciones: ["", ""], correcta: "" });
  let seleccion = null, preguntas = [], siguiente = null, iniciada = false, ocupada = false, incierta = false, guardada = null, version = 0, borrador = vacio();
  let ultima = { estado: "inactiva", mensaje: "" };
  let publicacionIncierta = false;
  let editando = null;
  let eliminacion = null, eliminacionIncierta = false;
  const sinGuardar = () => !guardada && (borrador.enunciado.trim() !== "" || borrador.opciones.some(o => o.trim() !== "") || borrador.correcta !== "");
  const puedePublicar = () => !!seleccion && !seleccion.publicada && Date.parse(seleccion.abre_en) > reloj() && iniciada && siguiente === null && preguntas.length > 0 &&
    !ocupada && !incierta && !publicacionIncierta && !eliminacion && !eliminacionIncierta && !sinGuardar();
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa: seleccion !== null, titulo: seleccion?.titulo || "", ocupada, incierta, estado, mensaje, siguiente,
      preguntas: preguntas.map(p => ({ ...p, opciones: p.opciones.map(o => ({ ...o })) })), borrador: { ...borrador, opciones: [...borrador.opciones] }, guardada,
      publicada: seleccion?.publicada === true, publicacionIncierta, puedePublicar: puedePublicar(),
      editando, eliminacion: eliminacion ? { ...eliminacion } : null, eliminacionIncierta,
      puedeEliminar: !!eliminacion && !ocupada && !eliminacionIncierta && !seleccion.publicada && Date.parse(seleccion.abre_en) > reloj(),
      puedeElegir: !!seleccion && iniciada && !ocupada && !incierta && !publicacionIncierta && !eliminacionIncierta && !seleccion.publicada && Date.parse(seleccion.abre_en) > reloj(),
      editable: !!seleccion && !ocupada && !incierta && !publicacionIncierta && !eliminacion && !eliminacionIncierta && !guardada && !seleccion.publicada && Date.parse(seleccion.abre_en) > reloj() });
  }
  function limpiar() { version++; seleccion = guardada = editando = eliminacion = null; preguntas = []; siguiente = null; iniciada = ocupada = incierta = publicacionIncierta = eliminacionIncierta = false; borrador = vacio(); publicar("inactiva", ""); }
  function interpretar(p) {
    if (!p || !uuid(p.id) || typeof p.enunciado !== "string" || !p.enunciado.trim() || p.enunciado.length > 4000 || !Number.isInteger(p.orden) || p.orden < 1 || p.orden > 2147483647 ||
        typeof p.puntaje !== "number" || !Number.isFinite(p.puntaje) || p.puntaje <= 0 || p.puntaje > 99999.99 || Number(p.puntaje.toFixed(2)) !== p.puntaje ||
        !Array.isArray(p.opciones) || p.opciones.length < 2 || p.opciones.length > 6) throw new Error();
    const ids = new Set(); let orden = 0;
    const opciones = p.opciones.map(o => {
      if (!o || !uuid(o.id) || ids.has(o.id) || !Number.isInteger(o.orden) || o.orden <= orden || typeof o.texto !== "string" || !o.texto.trim() || o.texto.length > 2000 || typeof o.correcta !== "boolean") throw new Error();
      ids.add(o.id); orden = o.orden; return { id: o.id, orden: o.orden, texto: o.texto, correcta: o.correcta };
    });
    if (opciones.filter(o => o.correcta).length !== 1 || new Set(opciones.map(o => o.texto.trim().toLowerCase())).size !== opciones.length) throw new Error();
    return { id: p.id, enunciado: p.enunciado, orden: p.orden, puntaje: p.puntaje, opciones };
  }
  async function ejecutar(operacion) {
    if (!seleccion || ocupada) return false;
    const actual = version; ocupada = true; publicar("cargando", "Procesando las preguntas de la evaluacion.");
    try { await operacion(() => actual === version); return actual === version; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      if ([400, 404, 409, 413, 415].includes(error?.estado)) incierta = false;
      if ([400, 404, 409, 413, 415].includes(error?.estado)) eliminacionIncierta = false;
      publicar("error", eliminacionIncierta ? "No se pudo confirmar la eliminacion. Actualiza todas las paginas de preguntas para comprobar el estado antes de repetirla."
        : error?.estado === 409 && publicacionIncierta ? "La evaluacion requiere preguntas completas y una apertura futura. Actualiza las evaluaciones y revisa su estado."
        : error?.estado === 409 ? "La posicion puede estar ocupada o la evaluacion ya no admite cambios. Actualiza las preguntas."
        : publicacionIncierta ? "No se pudo confirmar la publicacion. Actualiza las evaluaciones y vuelve a abrir sus preguntas para comprobar su estado."
        : incierta ? "No se pudo confirmar el guardado. Actualiza las preguntas antes de volver a agregarla."
        : "No se pudo completar la solicitud. Revisa los datos e intentalo nuevamente."); return false;
    } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
  }
  function cargar(reiniciar = false) {
    if (!reiniciar && iniciada && siguiente === null) return Promise.resolve(false);
    return ejecutar(async vigente => {
      const datos = await api.listarPreguntasDocente(seleccion.cursoId, seleccion.id, reiniciar ? null : siguiente); if (!vigente()) return;
      if (!Array.isArray(datos?.preguntas) || datos.preguntas.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      const previas = reiniciar || siguiente === null ? [] : preguntas, pagina = datos.preguntas.map(interpretar), todas = [...previas, ...pagina];
      if (new Set(todas.map(p => p.id)).size !== todas.length || todas.some((p, i) => i > 0 && p.orden <= todas[i - 1].orden) ||
          (datos.siguiente !== null && (datos.siguiente !== pagina.at(-1)?.id || (!reiniciar && datos.siguiente === siguiente)))) throw new Error();
      preguntas = todas; siguiente = datos.siguiente; iniciada = true;
      if (eliminacionIncierta && siguiente === null) {
        const presente = preguntas.some(p => p.id === eliminacion?.id);
        if (!presente) {
          if (editando === eliminacion?.id || guardada === eliminacion?.id) { editando = guardada = null; borrador = vacio(); }
          eliminacion = null;
        }
        eliminacionIncierta = false;
      }
      if (incierta && siguiente === null) {
        const encontrada = preguntas.find(p => (!editando || p.id === editando) && p.orden === Number(borrador.orden) && p.enunciado === borrador.enunciado.trim() && p.puntaje === Number(borrador.puntaje) &&
          p.opciones.length === borrador.opciones.length && p.opciones.every((o, i) => o.texto === borrador.opciones[i].trim() && o.correcta === (i === Number(borrador.correcta))));
        guardada = encontrada?.id || null; incierta = false;
      }
      publicar(preguntas.length ? "lista" : "vacia", preguntas.length ? "Preguntas consultadas." : "La evaluacion todavia no tiene preguntas.");
    });
  }
  return {
    limpiar, cargar,
    elegirEliminacion(id) {
      if (!seleccion || !iniciada || ocupada || incierta || publicacionIncierta || eliminacionIncierta || seleccion.publicada || Date.parse(seleccion.abre_en) <= reloj()) return false;
      const p = preguntas.find(p => p.id === id); if (!p) return false;
      eliminacion = { id: p.id, enunciado: p.enunciado, orden: p.orden };
      publicar("lista", "Revisa la pregunta seleccionada antes de confirmar su eliminacion del borrador."); return true;
    },
    cancelarEliminacion() {
      if (ocupada || eliminacionIncierta) return false;
      eliminacion = null; publicar("lista", "Eliminacion cancelada."); return true;
    },
    eliminar(confirmada = false) {
      if (confirmada !== true || !seleccion || !eliminacion || ocupada || incierta || publicacionIncierta || eliminacionIncierta || seleccion.publicada || Date.parse(seleccion.abre_en) <= reloj()) return Promise.resolve(false);
      return ejecutar(async vigente => {
        eliminacionIncierta = true;
        const datos = await api.eliminarPregunta(seleccion.cursoId, seleccion.id, eliminacion.id); if (!vigente()) return;
        if (datos?.pregunta?.id !== eliminacion.id) throw new Error();
        if (editando === eliminacion.id || guardada === eliminacion.id) { editando = guardada = null; borrador = vacio(); }
        eliminacion = null; eliminacionIncierta = false; preguntas = []; siguiente = null; iniciada = false;
        publicar("lista", "Pregunta eliminada y confirmada. Actualiza el listado para revisar las preguntas restantes antes de publicar.");
      });
    },
    elegirPregunta(id) {
      if (!seleccion || !iniciada || ocupada || incierta || publicacionIncierta || eliminacionIncierta || seleccion.publicada || Date.parse(seleccion.abre_en) <= reloj()) return false;
      const p = preguntas.find(p => p.id === id); if (!p) return false;
      editando = p.id; guardada = eliminacion = null;
      borrador = { enunciado: p.enunciado, orden: String(p.orden), puntaje: String(p.puntaje), opciones: p.opciones.map(o => o.texto), correcta: String(p.opciones.findIndex(o => o.correcta)) };
      publicar("lista", "Pregunta seleccionada para editar. Guarda los cambios o descarta la edicion antes de publicar."); return true;
    },
    publicarEvaluacion(confirmada = false) {
      if (confirmada !== true || !puedePublicar()) return Promise.resolve(false);
      return ejecutar(async vigente => {
        publicacionIncierta = true;
        const datos = await api.publicarEvaluacion(seleccion.cursoId, seleccion.id); if (!vigente()) return;
        const e = datos?.evaluacion;
        if (!e || e.id !== seleccion.id || e.titulo !== seleccion.titulo || e.publicada !== true || Date.parse(e.abre_en) !== Date.parse(seleccion.abre_en) ||
            !Number.isFinite(Date.parse(e.cierra_en)) || Date.parse(e.cierra_en) <= Date.parse(e.abre_en)) throw new Error();
        seleccion = { ...seleccion, publicada: true }; publicacionIncierta = false;
        publicar("lista", "Evaluacion publicada y confirmada. Las preguntas ya no se pueden modificar.");
        try { alCambiar(); } catch {}
      });
    },
    abrir(cursoId, evaluacion, roles) {
      if (!uuid(cursoId) || !uuid(evaluacion?.id) || typeof evaluacion.titulo !== "string" || !evaluacion.titulo.trim() || typeof evaluacion.publicada !== "boolean" ||
          !Number.isFinite(Date.parse(evaluacion.abre_en)) || !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return Promise.resolve(false); }
      if (ocupada) return Promise.resolve(false);
      limpiar(); seleccion = { cursoId, id: evaluacion.id, titulo: evaluacion.titulo, abre_en: evaluacion.abre_en, publicada: evaluacion.publicada }; return cargar();
    },
    editar(datos) {
      if (!seleccion || ocupada || incierta || publicacionIncierta || eliminacion || eliminacionIncierta || guardada || seleccion.publicada || Date.parse(seleccion.abre_en) <= reloj() || typeof datos?.enunciado !== "string" || datos.enunciado.length > 4000 ||
          typeof datos.orden !== "string" || datos.orden.length > 10 || typeof datos.puntaje !== "string" || datos.puntaje.length > 12 || !Array.isArray(datos.opciones) || datos.opciones.length < 2 || datos.opciones.length > 6 ||
          datos.opciones.some(o => typeof o !== "string" || o.length > 2000) || typeof datos.correcta !== "string") return false;
      borrador = { enunciado: datos.enunciado, orden: datos.orden, puntaje: datos.puntaje, opciones: [...datos.opciones], correcta: datos.correcta };
      publicar("lista", "Revisa los datos antes de guardar la pregunta."); return true;
    },
    nueva() {
      if (!seleccion || ocupada || incierta || publicacionIncierta || eliminacionIncierta) return false;
      editando = guardada = eliminacion = null; borrador = vacio(); publicar("lista", "Completa una nueva pregunta y elige una posicion libre."); return true;
    },
    guardar() {
      if (!seleccion || ocupada || incierta || publicacionIncierta || eliminacion || eliminacionIncierta || guardada || seleccion.publicada || Date.parse(seleccion.abre_en) <= reloj()) return Promise.resolve(false);
      const orden = Number(borrador.orden), puntaje = Number(borrador.puntaje), correcta = Number(borrador.correcta);
      if (!borrador.enunciado.trim() || !Number.isInteger(orden) || orden < 1 || orden > 2147483647 || !Number.isFinite(puntaje) || puntaje <= 0 || puntaje > 99999.99 || Number(puntaje.toFixed(2)) !== puntaje ||
          borrador.correcta === "" || !Number.isInteger(correcta) || correcta < 0 || correcta >= borrador.opciones.length || borrador.opciones.some(o => !o.trim()) ||
          new Set(borrador.opciones.map(o => o.trim().toLowerCase())).size !== borrador.opciones.length) { publicar("error", "Completa el enunciado, una posicion y puntaje validos, de 2 a 6 opciones diferentes y una unica respuesta correcta."); return Promise.resolve(false); }
      return ejecutar(async vigente => {
        incierta = true;
        const contenido = { enunciado: borrador.enunciado, orden, puntaje, opciones: borrador.opciones.map((texto, i) => ({ texto, correcta: i === correcta })) };
        const datos = editando ? await api.editarPregunta(seleccion.cursoId, seleccion.id, editando, contenido)
          : await api.agregarPregunta(seleccion.cursoId, seleccion.id, contenido); if (!vigente()) return;
        const p = interpretar(datos?.pregunta);
        if ((editando && p.id !== editando) || p.enunciado !== contenido.enunciado.trim() || p.orden !== orden || p.puntaje !== puntaje || p.opciones.length !== contenido.opciones.length ||
            p.opciones.some((o, i) => o.texto !== contenido.opciones[i].texto.trim() || o.correcta !== contenido.opciones[i].correcta)) throw new Error();
        incierta = false; guardada = p.id; iniciada = false; siguiente = null;
        publicar("lista", "Pregunta guardada y confirmada. Actualiza el listado para revisarla antes de publicar o prepara una nueva pregunta.");
      });
    }
  };
}
