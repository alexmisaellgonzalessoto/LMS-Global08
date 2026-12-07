export function crearControlClases({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const horario = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
  let curso = null;
  let clases = [];
  let siguiente = null;
  let iniciada = false;
  let ocupada = false;
  let noDisponible = false;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, curso: curso ? { ...curso } : null, clases: clases.map(clase => ({ ...clase })), siguiente });
  }

  async function cargar() {
    if (!curso || ocupada || noDisponible || (iniciada && siguiente === null)) return false;
    ocupada = true;
    const intento = version;
    publicar("cargando", "Cargando las clases del curso.");
    try {
      const datos = await api.listarClases(curso.id, siguiente);
      if (intento !== version) return false;
      if (!Array.isArray(datos?.clases) || datos.clases.length > 50 ||
          (datos.siguiente !== null && (typeof datos.siguiente !== "string" || !uuid.test(datos.siguiente)))) throw new Error();
      const vistos = new Set(clases.map(clase => clase.id));
      const pagina = datos.clases.map(clase => {
        if (!clase || typeof clase.id !== "string" || !uuid.test(clase.id) ||
            typeof clase.titulo !== "string" || !clase.titulo.trim() || clase.titulo.length > 200 ||
            typeof clase.descripcion !== "string" || clase.descripcion.length > 4000 ||
            typeof clase.inicio !== "string" || typeof clase.fin !== "string" ||
            !horario.test(clase.inicio) || !horario.test(clase.fin) ||
            !Number.isFinite(Date.parse(clase.inicio)) || !Number.isFinite(Date.parse(clase.fin)) ||
            Date.parse(clase.fin) <= Date.parse(clase.inicio)) throw new Error();
        const id = clase.id.toLowerCase();
        if (vistos.has(id)) throw new Error();
        vistos.add(id);
        return { id, titulo: clase.titulo, descripcion: clase.descripcion, inicio: clase.inicio, fin: clase.fin };
      });
      const nuevoCursor = datos.siguiente?.toLowerCase() ?? null;
      if (nuevoCursor !== null && (!pagina.length || nuevoCursor !== pagina.at(-1).id)) throw new Error();
      clases = [...clases, ...pagina];
      siguiente = nuevoCursor;
      iniciada = true;
      publicar(clases.length ? "lista" : "vacia", clases.length ? "Clases actualizadas." : "Este curso todav�a no tiene clases programadas.");
      return true;
    } catch (error) {
      if (intento !== version) return false;
      const sinAcceso = [401, 403].includes(error?.estado);
      noDisponible = error?.estado === 404;
      if (sinAcceso || noDisponible) {
        clases = [];
        siguiente = null;
        iniciada = false;
      }
      publicar(noDisponible ? "no_disponible" : "error", noDisponible
        ? "El curso ya no est� disponible para tu cuenta. Puedes volver a Mis cursos."
        : "No se pudieron cargar las clases. Int�ntalo nuevamente.");
      if (sinAcceso) {
        try { alPerderAcceso(error.estado); } catch {}
      }
      return false;
    } finally {
      if (intento === version) ocupada = false;
    }
  }

  return {
    abrir(nuevoCurso) {
      if (!nuevoCurso || typeof nuevoCurso.id !== "string" || !uuid.test(nuevoCurso.id) ||
          typeof nuevoCurso.nombre !== "string" || !nuevoCurso.nombre.trim() || nuevoCurso.nombre.length > 200 ||
          (nuevoCurso.codigo !== undefined && (typeof nuevoCurso.codigo !== "string" || nuevoCurso.codigo.length > 64))) return Promise.resolve(false);
      version++;
      curso = { id: nuevoCurso.id.toLowerCase(), nombre: nuevoCurso.nombre, codigo: nuevoCurso.codigo || "" };
      clases = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      noDisponible = false;
      return cargar();
    },
    cargar,
    limpiar() {
      version++;
      curso = null;
      clases = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      noDisponible = false;
      publicar("inactiva", "");
    }
  };
}
