export function crearControlNotificaciones({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let activa = false, ocupada = false, iniciada = false;
  let notificaciones = [], siguiente = null, version = 0;
  let ultima = { estado: "inactiva", mensaje: "" };
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa, ocupada, estado, mensaje, siguiente, notificaciones: notificaciones.map(n => ({ ...n })),
      sinLeerConsultadas: notificaciones.filter(n => n.leida_en === null).length });
  }
  function limpiar() {
    version++;
    activa = ocupada = iniciada = false;
    notificaciones = []; siguiente = null;
    publicar("inactiva", "");
  }
  function interpretar(n) {
    if (!n || !uuid(n.id) || typeof n.titulo !== "string" || !n.titulo.trim() || n.titulo.length > 200 ||
        typeof n.mensaje !== "string" || n.mensaje.length > 10000 || !fecha(n.creada_en) ||
        (n.leida_en !== null && (!fecha(n.leida_en) || Date.parse(n.leida_en) < Date.parse(n.creada_en)))) throw new Error();
    return { id: n.id, titulo: n.titulo, mensaje: n.mensaje, creada_en: n.creada_en, leida_en: n.leida_en };
  }
  async function ejecutar(operacion) {
    if (!activa || ocupada) return false;
    const actual = version;
    ocupada = true; publicar("cargando", "Consultando tus notificaciones.");
    try { await operacion(() => actual === version); return actual === version; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      publicar("error", "No se pudo confirmar la solicitud. Actualiza los avisos o vuelve a intentarlo.");
      return false;
    } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
  }
  function cargar(reiniciar = false) {
    if (!reiniciar && iniciada && siguiente === null) return Promise.resolve(false);
    return ejecutar(async vigente => {
      const cursor = reiniciar ? null : siguiente;
      const datos = await api.listarNotificaciones(cursor);
      if (!vigente()) return;
      if (!Array.isArray(datos?.notificaciones) || datos.notificaciones.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      const pagina = datos.notificaciones.map(interpretar);
      const todas = [...(reiniciar ? [] : notificaciones), ...pagina];
      if (new Set(todas.map(n => n.id)).size !== todas.length || (datos.siguiente !== null && (datos.siguiente === cursor || datos.siguiente !== pagina.at(-1)?.id))) throw new Error();
      notificaciones = todas; siguiente = datos.siguiente; iniciada = true;
      publicar(notificaciones.length ? "lista" : "vacia", notificaciones.length ? "Notificaciones actualizadas." : "Todavia no tienes notificaciones.");
    });
  }
  return {
    limpiar, cargar,
    abrir() { if (activa) return Promise.resolve(true); activa = true; return cargar(); },
    marcarLeida(id) {
      if (!notificaciones.some(n => n.id === id && n.leida_en === null)) return Promise.resolve(false);
      return ejecutar(async vigente => {
        const datos = await api.marcarNotificacionLeida(id);
        if (!vigente()) return;
        const nota = interpretar(datos);
        if (nota.id !== id || nota.leida_en === null) throw new Error();
        notificaciones = notificaciones.map(n => n.id === id ? nota : n);
        publicar("lista", "Notificacion marcada como leida.");
      });
    }
  };
}
