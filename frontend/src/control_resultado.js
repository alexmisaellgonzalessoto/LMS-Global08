export function crearControlResultado({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let seleccion = null;
  let version = 0;
  let ocupada = false;
  function publicar(estado, mensaje, resultado = null) {
    mostrar({ activa: seleccion !== null, titulo: seleccion?.titulo || "", estado, mensaje, resultado });
  }
  function limpiar() {
    version++;
    seleccion = null;
    ocupada = false;
    publicar("inactiva", "");
  }
  async function consultar() {
    if (!seleccion || ocupada) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Consultando el resultado de tu evaluacion.");
    try {
      const datos = await api.consultarResultado(seleccion.cursoId, seleccion.evaluacionId);
      if (intento !== version) return false;
      const r = datos?.resultado;
      if (!r || typeof r.id !== "string" || !uuid.test(r.id) || typeof r.evaluacion_id !== "string" ||
          r.evaluacion_id.toLowerCase() !== seleccion.evaluacionId || typeof r.porcentaje !== "number" || !Number.isFinite(r.porcentaje) ||
          r.porcentaje < 0 || r.porcentaje > 100 || Number(r.porcentaje.toFixed(2)) !== r.porcentaje ||
          !fecha(r.iniciado_en) || !fecha(r.finalizado_en) || Date.parse(r.finalizado_en) < Date.parse(r.iniciado_en)) throw new Error();
      publicar("lista", "Resultado consultado.", { porcentaje: r.porcentaje, iniciado_en: r.iniciado_en, finalizado_en: r.finalizado_en });
      return true;
    } catch (error) {
      if (intento !== version) return false;
      if ([401, 403].includes(error?.estado)) {
        limpiar();
        try { alPerderAcceso(error.estado); } catch {}
        return false;
      }
      if ([404, 409].includes(error?.estado)) {
        publicar("pendiente", error.estado === 409
          ? "El resultado requiere un intento finalizado y una evaluacion cerrada."
          : "No hay un resultado disponible para esta evaluacion en tu cuenta.");
        return true;
      }
      publicar("error", "No se pudo consultar el resultado. Vuelve a intentarlo.");
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }
  return {
    limpiar, consultar,
    abrir(cursoId, evaluacion) {
      if (![cursoId, evaluacion?.id].every(id => typeof id === "string" && uuid.test(id)) || evaluacion.publicada !== true ||
          typeof evaluacion.titulo !== "string" || !evaluacion.titulo.trim() || evaluacion.titulo.length > 200) {
        limpiar();
        return Promise.resolve(false);
      }
      limpiar();
      seleccion = { cursoId: cursoId.toLowerCase(), evaluacionId: evaluacion.id.toLowerCase(), titulo: evaluacion.titulo };
      return consultar();
    }
  };
}
