export function crearGestionCursos({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {} }) {
  let activa = false, ocupada = false, incierta = false, curso = null, version = 0;
  let borrador = { codigo: "", nombre: "", descripcion: "" };
  function publicar(mensaje) {
    mostrar({ activa, ocupada, incierta, mensaje, curso: curso ? { ...curso } : null, borrador: { ...borrador }, puedeCrear: activa && !ocupada && !incierta && !curso });
  }
  function limpiar() {
    version++; activa = ocupada = incierta = false; curso = null; borrador = { codigo: "", nombre: "", descripcion: "" }; publicar("");
  }
  return {
    limpiar,
    abrir(roles) {
      if (!Array.isArray(roles) || !roles.some(r => ["administradores", "responsables_institucion"].includes(r))) { limpiar(); return false; }
      activa = true; publicar(curso ? "Curso creado y confirmado." : "Completa los datos del curso. El codigo debe ser unico en tu institucion."); return true;
    },
    editar(datos) {
      if (!activa || ocupada || incierta || curso || typeof datos?.codigo !== "string" || datos.codigo.length > 64 || typeof datos.nombre !== "string" || datos.nombre.length > 200 ||
          typeof datos.descripcion !== "string" || datos.descripcion.length > 4000) return false;
      borrador = { codigo: datos.codigo, nombre: datos.nombre, descripcion: datos.descripcion }; return true;
    },
    async crear() {
      if (!activa || ocupada || incierta || curso) return false;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(borrador.codigo.trim()) || !borrador.nombre.trim()) {
        publicar("Indica un codigo de hasta 64 letras, numeros, puntos, guiones o guiones bajos, y un nombre para el curso."); return false;
      }
      const actual = version;
      ocupada = incierta = true; publicar("Creando el curso.");
      try {
        const datos = await api.crearCurso(borrador.codigo, borrador.nombre, borrador.descripcion);
        if (actual !== version) return false;
        const c = datos?.curso;
        if (!c || typeof c.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.id) ||
            c.codigo !== borrador.codigo.trim().toUpperCase() || c.nombre !== borrador.nombre.trim() || c.descripcion !== borrador.descripcion.trim() || c.activo !== true) throw new Error();
        curso = { id: c.id, codigo: c.codigo, nombre: c.nombre, descripcion: c.descripcion };
        ocupada = incierta = false; publicar("Curso creado y confirmado. Ya puedes consultarlo en Mis cursos.");
        try { alCambiar(); } catch {}
        return true;
      } catch (error) {
        if (actual !== version) return false;
        if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
        if ([400, 409, 413, 415].includes(error?.estado)) incierta = false;
        ocupada = false;
        publicar(error?.estado === 409 ? "Ya existe un curso con ese codigo. Consulta Mis cursos antes de elegir otro codigo."
          : incierta ? "No se pudo confirmar la creacion. Actualiza Mis cursos antes de volver a crear el curso."
          : "No se pudo crear el curso. Revisa los datos e intentalo nuevamente.");
        return false;
      } finally { if (actual === version) ocupada = false; }
    }
  };
}
