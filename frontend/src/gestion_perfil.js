export function crearGestionPerfil({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  let activa = false, ocupada = false, incierto = false, perfil = null, version = 0;
  let estado = "inactiva", mensaje = "";
  const copiar = p => p ? { ...p, roles: [...p.roles] } : null;
  function publicar(nuevoEstado = estado, nuevoMensaje = mensaje) {
    estado = nuevoEstado; mensaje = nuevoMensaje; mostrar({ activa, ocupada, incierto, perfil: copiar(perfil), estado, mensaje });
  }
  function limpiar() { version++; activa = ocupada = incierto = false; perfil = null; publicar("inactiva", ""); }
  async function ejecutar(operacion) {
    if (!activa || ocupada) return false;
    const actual = version; ocupada = true; publicar("cargando", "Consultando tu perfil.");
    try { const resultado = await operacion(() => actual === version); return actual === version && resultado !== false; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); alPerderAcceso(error.estado); return false; }
      publicar("error", "No se pudo consultar tu perfil. Puedes volver a intentar."); return false;
    } finally { if (actual === version) { ocupada = false; publicar(); } }
  }
  function cargar() {
    return ejecutar(async vigente => {
      const datos = await api.obtenerPerfil(); if (!vigente()) return;
      const p = datos?.usuario;
      if (!p || !uuid(p.id) || !uuid(p.institucion_id) || typeof p.nombre !== "string" || !p.nombre.trim() || p.nombre.length > 200 ||
          typeof p.correo !== "string" || !p.correo.trim() || p.correo.length > 320 || !Array.isArray(p.roles) ||
          p.roles.some(r => !["administradores", "responsables_institucion", "docentes", "estudiantes"].includes(r)) || new Set(p.roles).size !== p.roles.length ||
          (perfil && (perfil.id !== p.id || perfil.institucion_id !== p.institucion_id))) throw new Error();
      perfil = { id: p.id, institucion_id: p.institucion_id, nombre: p.nombre, correo: p.correo, roles: [...p.roles] };
      incierto = false; alCambiar(copiar(perfil)); publicar("lista", "Puedes actualizar tu nombre. El correo y los roles se consultan aqui.");
    });
  }
  return {
    limpiar, cargar,
    abrir() { limpiar(); activa = true; return cargar(); },
    guardar(nombre) {
      if (!perfil || incierto || typeof nombre !== "string" || !nombre.trim() || nombre.trim().length > 200 || nombre.trim() === perfil.nombre) return Promise.resolve(false);
      const nuevo = nombre.trim();
      return ejecutar(async vigente => {
        incierto = true; publicar("guardando", "Guardando tu nombre.");
        try {
          const datos = await api.actualizarNombre(nuevo); if (!vigente()) return;
          if (datos?.usuario?.id !== perfil.id || datos.usuario.nombre !== nuevo) throw new Error();
          perfil = { ...perfil, nombre: nuevo }; incierto = false; alCambiar(copiar(perfil)); publicar("lista", "Tu nombre se actualizo correctamente.");
        } catch (error) {
          if (!vigente()) return;
          if ([401, 403].includes(error?.estado)) throw error;
          publicar("error", "No se pudo confirmar el cambio. Actualiza la consulta del perfil antes de volver a guardar."); return false;
        }
      });
    }
  };
}
