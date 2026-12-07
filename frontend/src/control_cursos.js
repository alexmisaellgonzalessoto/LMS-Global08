export function crearControlCursos({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let cursos = [];
  let siguiente = null;
  let iniciada = false;
  let ocupada = false;
  let version = 0;

  function publicar(estado, mensaje) {
    mostrar({ estado, mensaje, cursos: cursos.map(curso => ({ ...curso })), siguiente });
  }

  return {
    async cargar() {
      if (ocupada || (iniciada && siguiente === null)) return false;
      ocupada = true;
      const intento = version;
      const cursor = siguiente;
      publicar("cargando", "Cargando tus cursos.");
      try {
        const datos = await api.listarCursos(cursor);
        if (intento !== version) return false;
        if (!Array.isArray(datos?.cursos) || datos.cursos.length > 50 ||
            (datos.siguiente !== null && (typeof datos.siguiente !== "string" || !uuid.test(datos.siguiente)))) throw new Error();
        let anterior = cursor;
        const pagina = datos.cursos.map(curso => {
          if (!curso || typeof curso.id !== "string" || !uuid.test(curso.id) ||
              typeof curso.codigo !== "string" || !curso.codigo.trim() || curso.codigo.length > 64 ||
              typeof curso.nombre !== "string" || !curso.nombre.trim() || curso.nombre.length > 200 ||
              typeof curso.descripcion !== "string" || curso.descripcion.length > 4000) throw new Error();
          const id = curso.id.toLowerCase();
          if (anterior !== null && id <= anterior) throw new Error();
          anterior = id;
          return { id, codigo: curso.codigo, nombre: curso.nombre, descripcion: curso.descripcion };
        });
        const nuevoCursor = datos.siguiente?.toLowerCase() ?? null;
        if (nuevoCursor !== null && (!pagina.length || nuevoCursor !== pagina.at(-1).id)) throw new Error();
        cursos = [...cursos, ...pagina];
        siguiente = nuevoCursor;
        iniciada = true;
        publicar(cursos.length ? "lista" : "vacia", cursos.length ? "Cursos actualizados." : "A�n no hay cursos disponibles para tu cuenta.");
        return true;
      } catch (error) {
        if (intento !== version) return false;
        const sinAcceso = [401, 403].includes(error?.estado);
        if (sinAcceso) {
          cursos = [];
          siguiente = null;
          iniciada = false;
        }
        publicar("error", sinAcceso ? "No se pudo autorizar el acceso a tus cursos." : "No se pudieron cargar los cursos. Int�ntalo nuevamente.");
        if (sinAcceso) {
          try { alPerderAcceso(error.estado); } catch {}
        }
        return false;
      } finally {
        if (intento === version) ocupada = false;
      }
    },

    limpiar() {
      version++;
      cursos = [];
      siguiente = null;
      iniciada = false;
      ocupada = false;
      publicar("inactiva", "");
    }
  };
}
