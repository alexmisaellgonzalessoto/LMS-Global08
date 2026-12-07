export function crearGestionSesion({ api, mostrar, actualizar, alPerderAcceso = () => {} }) {
  const uuid = valor => typeof valor === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor);
  let seleccion = null, ocupada = false, incierta = false, version = 0;
  function publicar(mensaje = "") {
    mostrar({ visible: seleccion !== null, ocupada, mensaje,
      puedeProgramar: !!seleccion && seleccion.estado === "sin_sesion" && !ocupada && !incierta,
      puedeIniciar: !!seleccion && seleccion.estado === "programada" && !ocupada && !incierta,
      puedeFinalizar: !!seleccion && seleccion.estado === "en_curso" && !ocupada && !incierta });
  }
  return {
    limpiar() { version++; seleccion = null; ocupada = incierta = false; publicar(); },
    seleccionar(datos) {
      version++; ocupada = incierta = false;
      seleccion = datos?.docente === true && [datos.cursoId, datos.claseId, datos.usuarioId].every(uuid) &&
        ["sin_sesion", "programada", "en_curso", "finalizada"].includes(datos.estado) &&
        (datos.estado === "sin_sesion" || datos.docenteId === datos.usuarioId) ? { ...datos } : null;
      publicar();
    },
    async ejecutar(accion, confirmada = false) {
      if (!seleccion || ocupada || incierta || !["programar", "iniciar", "finalizar"].includes(accion) ||
          seleccion.estado !== { programar: "sin_sesion", iniciar: "programada", finalizar: "en_curso" }[accion] ||
          (accion === "finalizar" && confirmada !== true)) return false;
      const actual = version;
      ocupada = true; incierta = true; publicar("Procesando la sesion de tu clase.");
      try {
        const s = await api.gestionarSesion(seleccion.cursoId, seleccion.claseId, accion);
        if (actual !== version) return false;
        if (!s || !uuid(s.id) || s.clase_id !== seleccion.claseId || s.docente_id !== seleccion.usuarioId ||
            s.estado !== { programar: "programada", iniciar: "en_curso", finalizar: "finalizada" }[accion]) throw new Error();
        publicar("Operacion confirmada. Actualizando el estado de la clase.");
        await actualizar();
        return true;
      } catch (error) {
        if (actual !== version) return false;
        if ([401, 403].includes(error?.estado)) {
          seleccion = null; publicar("No se pudo autorizar la gestion de la sesion.");
          try { alPerderAcceso(error.estado); } catch {}
        } else publicar("No se pudo confirmar la operacion. Actualiza el estado de la sesion antes de repetirla.");
        return false;
      } finally { if (actual === version) { ocupada = false; publicar("Actualiza el estado de la sesion para comprobar los cambios."); } }
    }
  };
}
