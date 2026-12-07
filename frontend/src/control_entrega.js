export function crearControlEntrega({ api, mostrar, alPerderAcceso = () => {}, reloj = Date.now }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const horario = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  let seleccion = null;
  let entrega = null;
  let contenido = "";
  let editada = false;
  let consultada = false;
  let ocupada = false;
  let incierta = false;
  let bloqueada = false;
  let plazoCerrado = false;
  let version = 0;

  function publicar(estado, mensaje) {
    const vencida = plazoCerrado || (seleccion !== null && Date.parse(seleccion.tarea.fecha_limite) <= reloj());
    const editable = seleccion !== null && seleccion.tarea.publicada && !vencida && !ocupada && !bloqueada;
    mostrar({ estado, mensaje, tarea: seleccion ? { ...seleccion.tarea } : null,
      entrega: entrega ? { ...entrega } : null, contenido, vencida, editable,
      puedeEnviar: editable && consultada && !incierta && !!contenido.trim() && contenido.length <= 20000 });
  }

  function interpretar(datos) {
    const registro = datos?.entrega;
    if (!registro || ![registro.id, registro.tarea_id, registro.usuario_id].every(valor => typeof valor === "string" && uuid.test(valor)) ||
        registro.tarea_id.toLowerCase() !== seleccion.tarea.id || registro.usuario_id.toLowerCase() !== seleccion.usuarioId ||
        typeof registro.contenido !== "string" || !registro.contenido.trim() || registro.contenido.length > 20000 ||
        typeof registro.entregada_en !== "string" || !horario.test(registro.entregada_en) || !Number.isFinite(Date.parse(registro.entregada_en))) throw new Error();
    return { id: registro.id, contenido: registro.contenido, entregada_en: registro.entregada_en };
  }

  function denegar(error) {
    if (![401, 403].includes(error?.estado)) return false;
    contenido = "";
    entrega = null;
    bloqueada = true;
    publicar("error", "No se pudo autorizar el acceso a tu entrega.");
    try { alPerderAcceso(error.estado); } catch {}
    return true;
  }

  async function consultar() {
    if (!seleccion || ocupada) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Consultando tu entrega…");
    try {
      let datos;
      try {
        datos = await api.consultarEntrega(seleccion.cursoId, seleccion.tarea.id);
      } catch (error) {
        if (error?.estado !== 404) throw error;
        datos = { entrega: null };
      }
      if (intento !== version) return false;
      entrega = datos?.entrega === null ? null : interpretar(datos);
      if (!editada || (entrega && entrega.contenido === contenido.trim())) {
        contenido = entrega?.contenido || "";
        editada = false;
      }
      consultada = true;
      incierta = false;
      ocupada = false;
      publicar("lista", editada ? "Consulta actualizada. Tu texto sin enviar se conserva."
        : entrega ? "Esta es tu última entrega registrada." : "Todavía no tienes una entrega registrada para esta tarea.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      ocupada = false;
      if (!denegar(error)) publicar("error", "No se pudo consultar tu entrega. Vuelve a intentarlo.");
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }

  return {
    abrir(cursoId, tarea, usuarioId) {
      if (![cursoId, tarea?.id, usuarioId].every(valor => typeof valor === "string" && uuid.test(valor)) ||
          typeof tarea.titulo !== "string" || !tarea.titulo.trim() || tarea.titulo.length > 200 || tarea.publicada !== true ||
          typeof tarea.fecha_limite !== "string" || !horario.test(tarea.fecha_limite) || !Number.isFinite(Date.parse(tarea.fecha_limite))) return Promise.resolve(false);
      version++;
      seleccion = { cursoId: cursoId.toLowerCase(), usuarioId: usuarioId.toLowerCase(),
        tarea: { id: tarea.id.toLowerCase(), titulo: tarea.titulo, fecha_limite: tarea.fecha_limite, publicada: true } };
      entrega = null;
      contenido = "";
      editada = consultada = ocupada = incierta = bloqueada = plazoCerrado = false;
      return consultar();
    },
    consultar,
    editar(texto) {
      if (!seleccion || ocupada || bloqueada || plazoCerrado || Date.parse(seleccion.tarea.fecha_limite) <= reloj() ||
          typeof texto !== "string" || texto.length > 20000) return false;
      contenido = texto;
      editada = true;
      publicar("edicion", "Tu texto aún no se ha enviado.");
      return true;
    },
    async guardar() {
      if (!seleccion || ocupada || bloqueada) return false;
      if (plazoCerrado || Date.parse(seleccion.tarea.fecha_limite) <= reloj()) {
        publicar("error", "El plazo de entrega ya terminó.");
        return false;
      }
      if (!consultada || incierta) {
        publicar("error", "Consulta tu entrega antes de volver a enviarla.");
        return false;
      }
      if (!contenido.trim() || contenido.length > 20000) {
        publicar("error", "Escribe una respuesta de hasta 20 000 caracteres.");
        return false;
      }
      ocupada = true;
      const intento = version;
      publicar("enviando", "Enviando tu entrega…");
      try {
        const datos = await api.guardarEntrega(seleccion.cursoId, seleccion.tarea.id, contenido);
        if (intento !== version) return false;
        entrega = interpretar(datos);
        contenido = entrega.contenido;
        editada = false;
        ocupada = false;
        publicar("guardada", "Tu entrega quedó registrada correctamente.");
        return true;
      } catch (error) {
        if (intento !== version) return false;
        ocupada = false;
        if (denegar(error)) return false;
        plazoCerrado = error?.estado === 409;
        bloqueada = error?.estado === 404;
        incierta = !Number.isInteger(error?.estado) || error.estado === 0 || error.estado >= 500;
        publicar("error", plazoCerrado ? "El plazo de entrega ya terminó. Tu texto se conserva."
          : bloqueada ? "La tarea ya no está disponible para enviar. Tu texto se conserva."
          : incierta ? "No se pudo confirmar el envío. Consulta tu entrega antes de volver a enviarla."
          : "No se pudo registrar la respuesta. Revisa tu texto e inténtalo nuevamente.");
        return false;
      } finally {
        if (intento === version) ocupada = false;
      }
    },
    limpiar() {
      version++;
      seleccion = entrega = null;
      contenido = "";
      editada = consultada = ocupada = incierta = bloqueada = plazoCerrado = false;
      publicar("inactiva", "");
    }
  };
}
