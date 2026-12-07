export function crearControlCalificacion({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const horario = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  let seleccion = null;
  let calificacion = null;
  let ocupada = false;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, activa: seleccion !== null, calificacion: calificacion ? { ...calificacion } : null });
  }

  function limpiar() {
    version++;
    seleccion = calificacion = null;
    ocupada = false;
    publicar("inactiva", "");
  }

  async function consultar() {
    if (!seleccion || ocupada) return false;
    ocupada = true;
    const intento = version;
    calificacion = null;
    publicar("cargando", "Consultando la calificaci�n de tu entrega.");
    try {
      const datos = await api.consultarCalificacion(seleccion.cursoId, seleccion.tareaId);
      if (intento !== version) return false;
      const nota = datos?.calificacion;
      if (!nota || typeof nota.entrega_id !== "string" || !uuid.test(nota.entrega_id) || nota.entrega_id.toLowerCase() !== seleccion.entregaId ||
          typeof nota.porcentaje !== "number" || !Number.isFinite(nota.porcentaje) || nota.porcentaje < 0 || nota.porcentaje > 100 ||
          Number(nota.porcentaje.toFixed(2)) !== nota.porcentaje || typeof nota.retroalimentacion !== "string" || nota.retroalimentacion.length > 4000 ||
          typeof nota.calificada_en !== "string" || !horario.test(nota.calificada_en) || !Number.isFinite(Date.parse(nota.calificada_en))) throw new Error();
      calificacion = { porcentaje: nota.porcentaje, retroalimentacion: nota.retroalimentacion, calificada_en: nota.calificada_en };
      publicar("lista", "Calificaci�n consultada correctamente.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      calificacion = null;
      if (error?.estado === 404) {
        publicar("pendiente", "Todav�a no hay una calificaci�n disponible para esta entrega.");
        return true;
      }
      publicar("error", "No se pudo consultar la calificaci�n. Vuelve a intentarlo.");
      if ([401, 403].includes(error?.estado)) {
        try { alPerderAcceso(error.estado); } catch {}
      }
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }

  return {
    abrir(cursoId, tareaId, entregaId) {
      if (![cursoId, tareaId, entregaId].every(valor => typeof valor === "string" && uuid.test(valor))) {
        limpiar();
        return Promise.resolve(false);
      }
      const nueva = { cursoId: cursoId.toLowerCase(), tareaId: tareaId.toLowerCase(), entregaId: entregaId.toLowerCase() };
      if (seleccion && Object.keys(nueva).every(campo => seleccion[campo] === nueva[campo])) return Promise.resolve(true);
      version++;
      seleccion = nueva;
      calificacion = null;
      ocupada = false;
      return consultar();
    },
    consultar,
    limpiar
  };
}
