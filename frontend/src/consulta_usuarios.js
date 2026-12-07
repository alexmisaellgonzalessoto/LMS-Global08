export function crearConsultaUsuarios({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const rolesValidos = ["administradores", "responsables_institucion", "docentes", "estudiantes"];
  let activa = false, usuarios = [], siguiente = null, iniciada = false, ocupada = false, detalle = null, version = 0;
  let estado = "inactiva", mensaje = "";
  function publicar(nuevoEstado = estado, nuevoMensaje = mensaje) {
    estado = nuevoEstado; mensaje = nuevoMensaje;
    mostrar({ activa, usuarios: usuarios.map(u => ({ ...u })), siguiente, ocupada, estado, mensaje,
      detalle: detalle ? { ...detalle, roles: [...detalle.roles] } : null });
  }
  function limpiar() {
    version++; activa = iniciada = ocupada = false; usuarios = []; siguiente = detalle = null; publicar("inactiva", "");
  }
  function validar(u) {
    if (!u || !uuid(u.id) || typeof u.nombre !== "string" || !u.nombre.trim() || u.nombre.length > 200 ||
        typeof u.correo !== "string" || !u.correo.trim() || u.correo.length > 320 || typeof u.activo !== "boolean") throw new Error();
    return { id: u.id.toLowerCase(), nombre: u.nombre, correo: u.correo, activo: u.activo };
  }
  async function ejecutar(operacion) {
    if (!activa || ocupada) return false;
    const actual = version; ocupada = true; publicar("cargando", "Consultando usuarios de tu institucion.");
    try { await operacion(() => actual === version); return actual === version; }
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
      if (reiniciar) detalle = null;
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
    consultar(usuarioId) {
      if (!activa || ocupada || !usuarios.some(u => u.id === usuarioId)) return Promise.resolve(false);
      detalle = null;
      return ejecutar(async vigente => {
        const datos = await api.consultarUsuario(usuarioId); if (!vigente()) return;
        const u = validar(datos?.usuario), roles = datos.usuario.roles;
        if (u.id !== usuarioId || !Array.isArray(roles) || roles.some(r => !rolesValidos.includes(r)) || new Set(roles).size !== roles.length) throw new Error();
        detalle = { ...u, roles: [...roles] }; publicar("detalle", "Consulta del usuario completada.");
      });
    }
  };
}
