export function crearControlResultadosDocente({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const fecha = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) && Number.isFinite(Date.parse(v));
  let seleccion = null, ocupada = false, iniciada = false, bloqueada = false;
  let resultados = [], siguiente = null, version = 0;
  let ultima = { estado: "inactiva", mensaje: "" };
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa: seleccion !== null, titulo: seleccion?.titulo || "", estado, mensaje, ocupada, siguiente, resultados: resultados.map(r => ({ ...r })) });
  }
  function limpiar() {
    version++; seleccion = null; resultados = []; siguiente = null; ocupada = iniciada = bloqueada = false;
    publicar("inactiva", "");
  }
  async function cargar(reiniciar = false) {
    if (!seleccion || ocupada || bloqueada || (!reiniciar && iniciada && siguiente === null)) return false;
    const actual = version;
    ocupada = true; publicar("cargando", "Consultando los resultados de la evaluacion.");
    try {
      const cursor = reiniciar ? null : siguiente;
      const datos = await api.listarResultados(seleccion.cursoId, seleccion.evaluacionId, cursor);
      if (actual !== version) return false;
      if (!Array.isArray(datos?.resultados) || datos.resultados.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      const previos = reiniciar ? [] : resultados;
      let anterior = previos.at(-1)?.id || "";
      const pagina = datos.resultados.map(r => {
        if (!r || !uuid(r.id) || r.id.toLowerCase() <= anterior || !uuid(r.usuario_id) || typeof r.nombre !== "string" || !r.nombre.trim() || r.nombre.length > 200 ||
            typeof r.porcentaje !== "number" || !Number.isFinite(r.porcentaje) || r.porcentaje < 0 || r.porcentaje > 100 || Number(r.porcentaje.toFixed(2)) !== r.porcentaje ||
            !fecha(r.iniciado_en) || !fecha(r.finalizado_en) || Date.parse(r.finalizado_en) < Date.parse(r.iniciado_en)) throw new Error();
        anterior = r.id.toLowerCase();
        return { id: anterior, nombre: r.nombre, porcentaje: r.porcentaje, iniciado_en: r.iniciado_en, finalizado_en: r.finalizado_en };
      });
      if (datos.siguiente !== null && (datos.siguiente.toLowerCase() !== pagina.at(-1)?.id || datos.siguiente === cursor)) throw new Error();
      resultados = [...previos, ...pagina]; siguiente = datos.siguiente; iniciada = true;
      publicar(resultados.length ? "lista" : "vacia", resultados.length ? "Resultados de intentos finalizados consultados." : "No hay intentos finalizados registrados para esta evaluacion.");
      return true;
    } catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      if ([404, 409].includes(error?.estado)) { resultados = []; siguiente = null; iniciada = false; }
      bloqueada = error?.estado === 404;
      publicar(error?.estado === 409 ? "pendiente" : bloqueada ? "no_disponible" : "error", error?.estado === 409
        ? "Los resultados estaran disponibles cuando cierre la evaluacion."
        : bloqueada ? "La evaluacion o el curso no estan disponibles para tu cuenta." : "No se pudieron consultar los resultados. Vuelve a intentarlo.");
      return false;
    } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
  }
  return {
    limpiar, cargar,
    abrir(cursoId, evaluacion, roles) {
      if (!uuid(cursoId) || !uuid(evaluacion?.id) || evaluacion.publicada !== true || typeof evaluacion.titulo !== "string" || !evaluacion.titulo.trim() || evaluacion.titulo.length > 200 ||
          !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return Promise.resolve(false); }
      if (ocupada && seleccion?.cursoId === cursoId && seleccion.evaluacionId === evaluacion.id) return Promise.resolve(false);
      limpiar(); seleccion = { cursoId, evaluacionId: evaluacion.id, titulo: evaluacion.titulo };
      return cargar();
    }
  };
}
