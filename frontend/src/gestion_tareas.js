export function fechaPeruAIso(valor) {
  if (typeof valor !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(valor)) return null;
  const fecha = new Date(`${valor}:00-05:00`);
  if (!Number.isFinite(fecha.getTime()) || new Date(fecha.getTime() - 18000000).toISOString().slice(0, 16) !== valor) return null;
  return fecha.toISOString();
}

export function crearGestionTareas({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {}, reloj = Date.now }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  let cursoId = null, tarea = null, ocupada = false, incierta = false, version = 0;
  let borrador = { titulo: "", descripcion: "", fecha: "" };
  const horaPeru = fecha => new Date(Date.parse(fecha) - 18000000).toISOString().slice(0, 16);
  const hayCambios = () => !!tarea && (borrador.titulo.trim() !== tarea.titulo || borrador.descripcion.trim() !== tarea.descripcion || borrador.fecha !== horaPeru(tarea.fecha_limite));
  function cargarBorrador() { borrador = { titulo: tarea.titulo, descripcion: tarea.descripcion, fecha: horaPeru(tarea.fecha_limite) }; }
  function publicar(mensaje) {
    mostrar({ activa: cursoId !== null, ocupada, incierta, mensaje, tarea: tarea ? { ...tarea } : null, borrador: { ...borrador },
      puedeCrear: !!cursoId && !tarea && !ocupada && !incierta,
      puedeEditar: !!tarea && !tarea.publicada && !ocupada && !incierta && hayCambios(),
      puedePublicar: !!tarea && !tarea.publicada && !ocupada && !incierta && !hayCambios() });
  }
  function limpiar() {
    version++; cursoId = tarea = null; ocupada = incierta = false; borrador = { titulo: "", descripcion: "", fecha: "" }; publicar("");
  }
  async function ejecutar(operacion) {
    if (!cursoId || ocupada || incierta) return false;
    const actual = version;
    ocupada = true; incierta = true; publicar("Guardando los cambios de la tarea.");
    try { await operacion(() => actual === version); return actual === version; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      if ([400, 404, 409, 413, 415].includes(error?.estado)) incierta = false;
      ocupada = false;
      publicar(incierta ? "No se pudo confirmar el cambio. Actualiza las tareas y abre el borrador registrado antes de repetir la operacion."
        : "No se pudo guardar la tarea. Revisa los datos, los permisos del curso y que la fecha limite siga vigente.");
      return false;
    } finally { if (actual === version) ocupada = false; }
  }
  return {
    limpiar,
    abrir(id, roles, existente = null) {
      if (!uuid(id) || !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return false; }
      if (ocupada) return false;
      if (cursoId === id && !existente && !tarea) { publicar("Continua con el borrador de la tarea."); return true; }
      if (existente && (!uuid(existente.id) || existente.publicada !== false || typeof existente.titulo !== "string" || !existente.titulo.trim() ||
          typeof existente.descripcion !== "string" || !Number.isFinite(Date.parse(existente.fecha_limite)))) return false;
      limpiar(); cursoId = id;
      if (existente) { tarea = { id: existente.id, titulo: existente.titulo, descripcion: existente.descripcion, fecha_limite: existente.fecha_limite, publicada: false }; cargarBorrador(); }
      publicar(tarea ? "Borrador registrado. Revisa su contenido antes de publicarlo." : "La tarea se guardara como borrador antes de publicarse."); return true;
    },
    editar(datos) {
      if (!cursoId || tarea?.publicada || ocupada || incierta || typeof datos?.titulo !== "string" || datos.titulo.length > 200 ||
          typeof datos.descripcion !== "string" || datos.descripcion.length > 10000 || typeof datos.fecha !== "string") return false;
      borrador = { titulo: datos.titulo, descripcion: datos.descripcion, fecha: datos.fecha };
      publicar(tarea && hayCambios() ? "Tienes cambios sin guardar. Guardalos antes de publicar la tarea." : "Borrador listo para guardar o publicar."); return true;
    },
    crear() {
      const limite = fechaPeruAIso(borrador.fecha);
      if (!cursoId || tarea || !borrador.titulo.trim() || !limite || Date.parse(limite) <= reloj()) { publicar("Indica un titulo y una fecha limite futura en horario de Peru."); return Promise.resolve(false); }
      return ejecutar(async vigente => {
        const datos = await api.crearTarea(cursoId, borrador.titulo, borrador.descripcion, limite);
        if (!vigente()) return;
        const t = datos?.tarea;
        if (!t || !uuid(t.id) || t.curso_id !== cursoId || t.publicada !== false || t.titulo !== borrador.titulo.trim() || t.descripcion !== borrador.descripcion.trim() || Date.parse(t.fecha_limite) !== Date.parse(limite)) throw new Error();
        tarea = { id: t.id, titulo: t.titulo, descripcion: t.descripcion, fecha_limite: t.fecha_limite, publicada: false };
        cargarBorrador();
        incierta = ocupada = false; publicar("Borrador guardado y confirmado. Puedes publicarlo cuando lo revises.");
        try { alCambiar(); } catch {}
      });
    },
    guardarCambios() {
      const limite = tarea && borrador.fecha === horaPeru(tarea.fecha_limite) ? tarea.fecha_limite : fechaPeruAIso(borrador.fecha);
      if (!tarea || tarea.publicada || !hayCambios()) return Promise.resolve(false);
      if (!borrador.titulo.trim() || !limite || Date.parse(limite) <= reloj()) { publicar("Indica un titulo y una fecha limite futura en horario de Peru."); return Promise.resolve(false); }
      return ejecutar(async vigente => {
        const datos = await api.editarTarea(cursoId, tarea.id, borrador.titulo, borrador.descripcion, limite);
        if (!vigente()) return;
        const t = datos?.tarea;
        if (!t || t.id !== tarea.id || t.curso_id !== cursoId || t.publicada !== false || t.titulo !== borrador.titulo.trim() || t.descripcion !== borrador.descripcion.trim() || Date.parse(t.fecha_limite) !== Date.parse(limite)) throw new Error();
        tarea = { id: t.id, titulo: t.titulo, descripcion: t.descripcion, fecha_limite: t.fecha_limite, publicada: false };
        cargarBorrador(); incierta = ocupada = false; publicar("Cambios del borrador guardados y confirmados.");
        try { alCambiar(); } catch {}
      });
    },
    publicar(confirmada = false) {
      if (!tarea || tarea.publicada || confirmada !== true || hayCambios()) return Promise.resolve(false);
      return ejecutar(async vigente => {
        const datos = await api.publicarTarea(cursoId, tarea.id);
        if (!vigente()) return;
        const t = datos?.tarea;
        if (!t || t.id !== tarea.id || t.curso_id !== cursoId || t.publicada !== true || t.titulo !== tarea.titulo || Date.parse(t.fecha_limite) !== Date.parse(tarea.fecha_limite)) throw new Error();
        tarea = { ...tarea, publicada: true }; incierta = ocupada = false; publicar("Tarea publicada y confirmada. Ya esta disponible para los estudiantes.");
        try { alCambiar(); } catch {}
      });
    }
  };
}
