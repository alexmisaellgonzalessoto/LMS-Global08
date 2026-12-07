export function crearControlRevision({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let seleccion = null, ocupada = false, iniciada = false, bloqueada = false;
  let entregas = [], siguiente = null, version = 0;
  let ultima = { estado: "inactiva", mensaje: "" };
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa: seleccion !== null, titulo: seleccion?.titulo || "", ocupada, estado, mensaje, siguiente, entregas: entregas.map(e => ({ ...e })) });
  }
  function limpiar() {
    version++; seleccion = null; entregas = []; siguiente = null; ocupada = iniciada = bloqueada = false;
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
    abrir(cursoId, tarea, roles) {
      if (!uuid(cursoId) || !uuid(tarea?.id) || typeof tarea.titulo !== "string" || !tarea.titulo.trim() || tarea.titulo.length > 200 ||
          !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return Promise.resolve(false); }
      if (ocupada && seleccion?.cursoId === cursoId && seleccion.tareaId === tarea.id) return Promise.resolve(false);
      limpiar(); seleccion = { cursoId, tareaId: tarea.id, titulo: tarea.titulo };
      return cargar();
    }
  };
}
