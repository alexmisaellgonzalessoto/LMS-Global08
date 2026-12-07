export function crearControlRevision({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let seleccion = null, ocupada = false, iniciada = false, bloqueada = false;
  let entregas = [], siguiente = null, version = 0;
  let ultima = { estado: "inactiva", mensaje: "" };
  let borradores = new Map();
  let notas = new Map();
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa: seleccion !== null, cursoId: seleccion?.cursoId || null, tareaId: seleccion?.tareaId || null, titulo: seleccion?.titulo || "", ocupada, estado, mensaje, siguiente, entregas: entregas.map(e => ({ ...e })),
      borradores: Object.fromEntries([...borradores].map(([id, valor]) => [id, { ...valor }])),
      notas: Object.fromEntries([...notas].map(([id, valor]) => [id, { ...valor }])) });
  }
  function limpiar() {
    version++; seleccion = null; entregas = []; siguiente = null; ocupada = iniciada = bloqueada = false;
    borradores.clear(); notas.clear();
    publicar("inactiva", "");
  }
  async function cargar(reiniciar = false) {
    if (!seleccion || ocupada || bloqueada || (!reiniciar && iniciada && siguiente === null)) return false;
    const actual = version;
    ocupada = true; publicar("cargando", "Consultando las entregas de la tarea.");
    try {
      const cursor = reiniciar ? null : siguiente;
      const datos = await api.listarEntregas(seleccion.cursoId, seleccion.tareaId, cursor);
      if (actual !== version) return false;
      if (!Array.isArray(datos?.entregas) || datos.entregas.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      const previas = reiniciar ? [] : entregas;
      let anterior = previas.at(-1)?.id || "";
      const pagina = datos.entregas.map(e => {
        if (!e || !uuid(e.id) || e.id.toLowerCase() <= anterior || !uuid(e.usuario_id) || typeof e.nombre !== "string" || !e.nombre.trim() || e.nombre.length > 200 ||
            typeof e.contenido !== "string" || !e.contenido.trim() || e.contenido.length > 20000 || !fecha(e.entregada_en)) throw new Error();
        anterior = e.id.toLowerCase();
        return { id: anterior, usuario_id: e.usuario_id, nombre: e.nombre, contenido: e.contenido, entregada_en: e.entregada_en };
      });
      if (datos.siguiente !== null && (datos.siguiente.toLowerCase() !== pagina.at(-1)?.id || datos.siguiente === cursor)) throw new Error();
      entregas = [...previas, ...pagina]; siguiente = datos.siguiente; iniciada = true;
      publicar(entregas.length ? "lista" : "vacia", entregas.length ? "Entregas consultadas." : "Esta tarea todavia no tiene entregas registradas.");
      return true;
    } catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      bloqueada = error?.estado === 404;
      if (bloqueada) { entregas = []; siguiente = null; }
      publicar(bloqueada ? "no_disponible" : "error", bloqueada ? "La tarea o el curso no estan disponibles para tu cuenta." : "No se pudieron consultar las entregas. Vuelve a intentarlo.");
      return false;
    } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
  }
  return {
    limpiar, cargar,
    editar(id, porcentaje, retroalimentacion) {
      if (!seleccion || ocupada || bloqueada || !entregas.some(e => e.id === id) || typeof porcentaje !== "string" || porcentaje.length > 20 ||
          typeof retroalimentacion !== "string" || retroalimentacion.length > 4000) return false;
      borradores.set(id, { porcentaje, retroalimentacion });
      return true;
    },
    async calificar(id) {
      const borrador = borradores.get(id);
      if (!seleccion || ocupada || bloqueada || !entregas.some(e => e.id === id) || !borrador) return false;
      const porcentaje = Number(borrador.porcentaje);
      if (!borrador.porcentaje.trim() || !Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100 || Number(porcentaje.toFixed(2)) !== porcentaje) {
        publicar("error", "Indica un porcentaje entre 0 y 100 con hasta dos decimales."); return false;
      }
      const actual = version;
      ocupada = true; notas.delete(id); publicar("cargando", "Guardando la calificacion de la entrega.");
      try {
        const datos = await api.calificarEntrega(seleccion.cursoId, seleccion.tareaId, id, porcentaje, borrador.retroalimentacion);
        if (actual !== version) return false;
        const n = datos?.calificacion;
        if (!n || n.entrega_id !== id || n.porcentaje !== porcentaje || n.retroalimentacion !== borrador.retroalimentacion.trim() || !fecha(n.calificada_en)) throw new Error();
        notas.set(id, { porcentaje: n.porcentaje, retroalimentacion: n.retroalimentacion, calificada_en: n.calificada_en });
        publicar("lista", "Calificacion y retroalimentacion guardadas y confirmadas.");
        return true;
      } catch (error) {
        if (actual !== version) return false;
        if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
        publicar("error", error?.estado === 409 ? "La tarea todavia admite entregas. Puedes calificarla cuando venza el plazo."
          : "No se pudo confirmar la calificacion. La seleccion se conserva; no se ha repetido el envio.");
        return false;
      } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
    },
    abrir(cursoId, tarea, roles) {
      if (!uuid(cursoId) || !uuid(tarea?.id) || typeof tarea.titulo !== "string" || !tarea.titulo.trim() || tarea.titulo.length > 200 ||
          !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return Promise.resolve(false); }
      if (ocupada && seleccion?.cursoId === cursoId && seleccion.tareaId === tarea.id) return Promise.resolve(false);
      limpiar(); seleccion = { cursoId, tareaId: tarea.id, titulo: tarea.titulo };
      return cargar();
    }
  };
}
