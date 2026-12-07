export function crearControlTareas({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const horario = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  let cursoId = null;
  let tareas = [];
  let siguiente = null;
  let iniciada = false;
  let ocupada = false;
  let noDisponible = false;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, cursoId, tareas: tareas.map(tarea => ({ ...tarea })), siguiente });
  }

  async function cargar() {
    if (!cursoId || ocupada || noDisponible || (iniciada && siguiente === null)) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Cargando las tareas del curso.");
    try {
      const datos = await api.listarTareas(cursoId, siguiente);
      if (intento !== version) return false;
      if (!Array.isArray(datos?.tareas) || datos.tareas.length > 50 ||
          (datos.siguiente !== null && (typeof datos.siguiente !== "string" || !uuid.test(datos.siguiente)))) throw new Error();
      const vistos = new Set(tareas.map(tarea => tarea.id));
      const pagina = datos.tareas.map(tarea => {
        if (!tarea || typeof tarea.id !== "string" || !uuid.test(tarea.id) ||
            typeof tarea.titulo !== "string" || !tarea.titulo.trim() || tarea.titulo.length > 200 ||
            typeof tarea.descripcion !== "string" || tarea.descripcion.length > 10000 || typeof tarea.publicada !== "boolean" ||
            typeof tarea.fecha_limite !== "string" || !horario.test(tarea.fecha_limite) || !Number.isFinite(Date.parse(tarea.fecha_limite))) throw new Error();
        const id = tarea.id.toLowerCase();
        if (vistos.has(id)) throw new Error();
        vistos.add(id);
        return { id, titulo: tarea.titulo, descripcion: tarea.descripcion, fecha_limite: tarea.fecha_limite, publicada: tarea.publicada };
      });
      const nuevoCursor = datos.siguiente?.toLowerCase() ?? null;
      if (nuevoCursor !== null && (!pagina.length || nuevoCursor !== pagina.at(-1).id)) throw new Error();
      tareas = [...tareas, ...pagina];
      siguiente = nuevoCursor;
      iniciada = true;
      publicar(tareas.length ? "lista" : "vacia", tareas.length ? "Tareas actualizadas." : "Este curso todav�a no tiene tareas disponibles para tu cuenta.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      const sinAcceso = [401, 403].includes(error?.estado);
      noDisponible = error?.estado === 404;
      if (sinAcceso || noDisponible) {
        tareas = [];
        siguiente = null;
        iniciada = false;
      }
      publicar(noDisponible ? "no_disponible" : "error", noDisponible
        ? "El curso ya no est� disponible para tu cuenta. Puedes volver a Mis cursos."
        : "No se pudieron cargar las tareas. Int�ntalo nuevamente.");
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
      tareas = [];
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
      tareas = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      noDisponible = false;
      publicar("inactiva", "");
    }
  };
}
