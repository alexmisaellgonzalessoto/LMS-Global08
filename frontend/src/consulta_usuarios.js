export function crearConsultaUsuarios({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const rolesValidos = ["administradores", "responsables_institucion", "docentes", "estudiantes"];
  let activa = false, usuarios = [], siguiente = null, iniciada = false, ocupada = false, detalle = null, version = 0;
  let cambio = null, incierto = false;
  let estado = "inactiva", mensaje = "";
  function publicar(nuevoEstado = estado, nuevoMensaje = mensaje) {
    estado = nuevoEstado; mensaje = nuevoMensaje;
    mostrar({ cambio: cambio ? { ...cambio, ...(cambio.roles ? { roles: [...cambio.roles] } : {}) } : null, incierto, activa, usuarios: usuarios.map(u => ({ ...u })), siguiente, ocupada, estado, mensaje,
      detalle: detalle ? { ...detalle, roles: [...detalle.roles] } : null });
  }
  function limpiar() {
    cambio = null; incierto = false; version++; activa = iniciada = ocupada = false; usuarios = []; siguiente = detalle = null; publicar("inactiva", "");
  }
  function validar(u) {
    if (!u || !uuid(u.id) || typeof u.nombre !== "string" || !u.nombre.trim() || u.nombre.length > 200 ||
        typeof u.correo !== "string" || !u.correo.trim() || u.correo.length > 320 || typeof u.activo !== "boolean") throw new Error();
    return { id: u.id.toLowerCase(), nombre: u.nombre, correo: u.correo, activo: u.activo };
  }
  async function ejecutar(operacion) {
    if (!activa || ocupada) return false;
    const actual = version; ocupada = true; publicar("cargando", "Consultando usuarios de tu institucion.");
    try { const resultado = await operacion(() => actual === version); return actual === version && resultado !== false; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); alPerderAcceso(error.estado); return false; }
      publicar("error", error?.estado === 404 ? "El usuario ya no esta disponible para tu cuenta." : "No se pudo consultar. Puedes volver a intentar.");
      return false;
    } finally { if (actual === version) { ocupada = false; publicar(); } }
  }
  function cargar(reiniciar = false) {
    if (iniciada && siguiente === null && !reiniciar) return Promise.resolve(false);
    return ejecutar(async vigente => {
      const cursor = reiniciar ? null : siguiente;
      const datos = await api.listarUsuarios(cursor); if (!vigente()) return;
      if (!Array.isArray(datos?.usuarios) || datos.usuarios.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      let anterior = reiniciar ? "" : usuarios.at(-1)?.id || "";
      const pagina = datos.usuarios.map(u => { const limpio = validar(u); if (limpio.id <= anterior) throw new Error(); anterior = limpio.id; return limpio; });
      if (datos.siguiente !== null && (datos.siguiente.toLowerCase() !== pagina.at(-1)?.id || datos.siguiente.toLowerCase() === cursor)) throw new Error();
      usuarios = [...(reiniciar ? [] : usuarios), ...pagina]; siguiente = datos.siguiente?.toLowerCase() ?? null; iniciada = true;
      if (reiniciar) { detalle = null; cambio = null; incierto = false; }
      publicar("lista", usuarios.length ? "Elige un usuario para consultar sus roles y estado." : "No hay usuarios en tu institucion.");
    });
  }
  return {
    limpiar, cargar,
    abrir(roles) {
      limpiar();
      if (!Array.isArray(roles) || !roles.some(r => rolesValidos.slice(0, 2).includes(r))) return Promise.resolve(false);
      activa = true; return cargar();
    },
    prepararCambio() {
      if (!activa || ocupada || !detalle || incierto || detalle.roles.some(r => rolesValidos.slice(0, 2).includes(r))) return false;
      cambio = { tipo: "estado", id: detalle.id, nombre: detalle.nombre, activo: !detalle.activo };
      publicar("confirmacion", (cambio.activo ? "Activar" : "Desactivar") + " la cuenta de " + cambio.nombre + ". Confirma para aplicar el cambio."); return true;
    },
    prepararRoles(roles) {
      if (!activa || ocupada || !detalle || incierto || detalle.roles.some(r => rolesValidos.slice(0, 2).includes(r)) ||
          !Array.isArray(roles) || roles.length > 2 || roles.some(r => !rolesValidos.slice(2).includes(r)) || new Set(roles).size !== roles.length) return false;
      const nuevos = [...roles].sort();
      if (JSON.stringify(nuevos) === JSON.stringify([...detalle.roles].sort())) return false;
      cambio = { tipo: "roles", id: detalle.id, nombre: detalle.nombre, roles: nuevos };
      publicar("confirmacion", "Revisa los roles elegidos antes de confirmar. Los roles de los cursos se gestionan por separado."); return true;
    },
    cambiarRoles(confirmada = false) {
      if (confirmada !== true || cambio?.tipo !== "roles" || incierto) return Promise.resolve(false);
      return ejecutar(async vigente => {
        const solicitud = { ...cambio, roles: [...cambio.roles] }; incierto = true;
        publicar("guardando", "Guardando los roles de la cuenta.");
        try {
          const datos = await api.cambiarRolesUsuario(solicitud.id, solicitud.roles); if (!vigente()) return;
          const roles = datos?.usuario?.roles;
          if (datos?.usuario?.id !== solicitud.id || !Array.isArray(roles) || JSON.stringify([...roles].sort()) !== JSON.stringify(solicitud.roles)) throw new Error();
          detalle = { ...detalle, roles: [...solicitud.roles] }; incierto = false; cambio = null;
          publicar("detalle", "Roles de la cuenta actualizados y confirmados.");
        } catch (error) {
          if (!vigente()) return;
          cambio = null;
          if (![401, 403].includes(error?.estado)) {
            publicar("error", "No se pudo confirmar el cambio. Consulta de nuevo el detalle antes de volver a modificar esta cuenta."); return false;
          }
          throw error;
        }
      });
    },
    cancelarCambio() {
      if (ocupada) return false;
      cambio = null; publicar("detalle", "Cambio cancelado."); return true;
    },
    cambiarEstado(confirmada = false) {
      if (confirmada !== true || cambio?.tipo !== "estado" || incierto) return Promise.resolve(false);
      return ejecutar(async vigente => {
        const solicitud = { ...cambio }; incierto = true;
        publicar("guardando", "Guardando el estado de la cuenta.");
        try {
          const datos = await api.cambiarEstadoUsuario(solicitud.id, solicitud.activo); if (!vigente()) return;
          if (datos?.usuario?.id !== solicitud.id || datos.usuario.activo !== solicitud.activo) throw new Error();
          detalle = { ...detalle, activo: solicitud.activo };
          usuarios = usuarios.map(u => u.id === solicitud.id ? { ...u, activo: solicitud.activo } : u);
          incierto = false; cambio = null; publicar("detalle", "Estado de la cuenta actualizado y confirmado.");
        } catch (error) {
          if (!vigente()) return;
          cambio = null;
          if (![401, 403].includes(error?.estado)) {
            publicar("error", "No se pudo confirmar el cambio. Consulta de nuevo el detalle antes de volver a modificar esta cuenta."); return false;
          }
          throw error;
        }
      });
    },
    consultar(usuarioId) {
      if (!activa || ocupada || !usuarios.some(u => u.id === usuarioId)) return Promise.resolve(false);
      detalle = null; cambio = null;
      return ejecutar(async vigente => {
        const datos = await api.consultarUsuario(usuarioId); if (!vigente()) return;
        const u = validar(datos?.usuario), roles = datos.usuario.roles;
        if (u.id !== usuarioId || !Array.isArray(roles) || roles.some(r => !rolesValidos.includes(r)) || new Set(roles).size !== roles.length) throw new Error();
        usuarios = usuarios.map(anterior => anterior.id === u.id ? { ...u } : anterior);
        detalle = { ...u, roles: [...roles] }; incierto = false; publicar("detalle", "Consulta del usuario completada.");
      });
    }
  };
}
