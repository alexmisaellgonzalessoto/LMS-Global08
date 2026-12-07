export function crearControlEvaluaciones({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const horario = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  let cursoId = null;
  let evaluaciones = [];
  let siguiente = null;
  let iniciada = false;
  let ocupada = false;
  let noDisponible = false;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, cursoId, evaluaciones: evaluaciones.map(evaluacion => ({ ...evaluacion })), siguiente });
  }

  async function cargar() {
    if (!cursoId || ocupada || noDisponible || (iniciada && siguiente === null)) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Cargando las evaluaciones del curso.");
    try {
      const datos = await api.listarEvaluaciones(cursoId, siguiente);
      if (intento !== version) return false;
      if (!Array.isArray(datos?.evaluaciones) || datos.evaluaciones.length > 50 ||
          (datos.siguiente !== null && (typeof datos.siguiente !== "string" || !uuid.test(datos.siguiente)))) throw new Error();
      const vistos = new Set(evaluaciones.map(evaluacion => evaluacion.id));
      const pagina = datos.evaluaciones.map(evaluacion => {
        if (!evaluacion || typeof evaluacion.id !== "string" || !uuid.test(evaluacion.id) ||
            typeof evaluacion.titulo !== "string" || !evaluacion.titulo.trim() || evaluacion.titulo.length > 200 ||
            typeof evaluacion.descripcion !== "string" || evaluacion.descripcion.length > 10000 || typeof evaluacion.publicada !== "boolean" ||
            typeof evaluacion.abre_en !== "string" || !horario.test(evaluacion.abre_en) || !Number.isFinite(Date.parse(evaluacion.abre_en)) || typeof evaluacion.cierra_en !== "string" || !horario.test(evaluacion.cierra_en) || !Number.isFinite(Date.parse(evaluacion.cierra_en)) || Date.parse(evaluacion.cierra_en) <= Date.parse(evaluacion.abre_en)) throw new Error();
        const id = evaluacion.id.toLowerCase();
        if (vistos.has(id)) throw new Error();
        vistos.add(id);
        return { id, titulo: evaluacion.titulo, descripcion: evaluacion.descripcion, abre_en: evaluacion.abre_en, cierra_en: evaluacion.cierra_en, publicada: evaluacion.publicada };
      });
      const nuevoCursor = datos.siguiente?.toLowerCase() ?? null;
      if (nuevoCursor !== null && (!pagina.length || nuevoCursor !== pagina.at(-1).id)) throw new Error();
      evaluaciones = [...evaluaciones, ...pagina];
      siguiente = nuevoCursor;
      iniciada = true;
      publicar(evaluaciones.length ? "lista" : "vacia", evaluaciones.length ? "Evaluaciones actualizadas." : "Este curso todav�a no tiene evaluaciones disponibles para tu cuenta.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      const sinAcceso = [401, 403].includes(error?.estado);
      noDisponible = error?.estado === 404;
      if (sinAcceso || noDisponible) {
        evaluaciones = [];
        siguiente = null;
        iniciada = false;
      }
      publicar(noDisponible ? "no_disponible" : "error", noDisponible
        ? "El curso ya no est� disponible para tu cuenta. Puedes volver a Mis cursos."
        : "No se pudieron cargar las evaluaciones. Int�ntalo nuevamente.");
      if (sinAcceso) {
        try { alPerderAcceso(error.estado); } catch {}
      }
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }

  return {
    abrir(nuevoCursoId) {
      if (typeof nuevoCursoId !== "string" || !uuid.test(nuevoCursoId)) return Promise.resolve(false);
      if (cursoId === nuevoCursoId.toLowerCase()) return Promise.resolve(true);
      version++;
      cursoId = nuevoCursoId.toLowerCase();
      evaluaciones = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      noDisponible = false;
      return cargar();
    },
    cargar,
    limpiar() {
      version++;
      cursoId = null;
      evaluaciones = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      noDisponible = false;
      publicar("inactiva", "");
    }
  };
}
