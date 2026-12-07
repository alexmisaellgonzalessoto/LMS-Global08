export function crearControlSesion({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  const fecha = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
  let seleccion = null;
  let ocupada = false;
  let version = 0;
  function publicar(estado, mensaje, sesion = null) {
    mostrar({ activa: seleccion !== null, cursoId: seleccion?.cursoId || null, claseId: seleccion?.claseId || null, titulo: seleccion?.titulo || "", estado, mensaje, sesion });
  }
  function limpiar() {
    version++;
    seleccion = null;
    ocupada = false;
    publicar("inactiva", "");
  }
  async function consultar() {
    if (!seleccion || ocupada) return false;
    const actual = version;
    ocupada = true;
    publicar("cargando", "Consultando la sesion de la clase.");
    try {
      const s = await api.consultarSesion(seleccion.cursoId, seleccion.claseId);
      if (actual !== version) return false;
      if (!s || !uuid(s.id) || s.clase_id !== seleccion.claseId || !["programada", "en_curso", "finalizada"].includes(s.estado) || !fecha(s.creada_en) ||
          (s.estado === "programada" && (s.iniciada_en !== null || s.finalizada_en !== null)) ||
          (s.estado !== "programada" && (!fecha(s.iniciada_en) || Date.parse(s.iniciada_en) < Date.parse(s.creada_en))) ||
          (s.estado === "en_curso" && s.finalizada_en !== null) ||
          (s.estado === "finalizada" && (!fecha(s.finalizada_en) || Date.parse(s.finalizada_en) < Date.parse(s.iniciada_en)))) throw new Error();
      publicar("lista", { programada: "La sesion esta programada y aun no ha comenzado.", en_curso: "La sesion esta en curso.", finalizada: "La sesion ya finalizo." }[s.estado],
        { id: s.id, docente_id: s.docente_id, clase_id: s.clase_id, curso_id: seleccion.cursoId, estado: s.estado, creada_en: s.creada_en, iniciada_en: s.iniciada_en, finalizada_en: s.finalizada_en });
      return true;
    } catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) {
        limpiar();
        try { alPerderAcceso(error.estado); } catch {}
        return false;
      }
      publicar(error?.estado === 404 ? "no_disponible" : "error", error?.estado === 404
        ? "No hay una sesion disponible para esta clase en tu cuenta."
        : "No se pudo consultar la sesion. Vuelve a intentarlo.");
      return false;
    } finally { if (actual === version) ocupada = false; }
  }
  return {
    limpiar, consultar,
    abrir(cursoId, clase) {
      if (!uuid(cursoId) || !uuid(clase?.id) || typeof clase.titulo !== "string" || !clase.titulo.trim() || clase.titulo.length > 200) {
        limpiar(); return Promise.resolve(false);
      }
      if (ocupada && seleccion?.cursoId === cursoId && seleccion.claseId === clase.id) return Promise.resolve(false);
      limpiar();
      seleccion = { cursoId, claseId: clase.id, titulo: clase.titulo };
      return consultar();
    }
  };
}
