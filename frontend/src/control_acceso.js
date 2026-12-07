export function crearControlAcceso({ sesion, api, mostrar, navegar, limpiarRetorno }) {
  let ocupada = false;
  let version = 0;

  function error() {
    mostrar({ estado: "error", mensaje: "No se pudo completar el acceso. Int�ntalo nuevamente." });
  }

  return {
    async iniciar() {
      if (ocupada) return false;
      ocupada = true;
      const intento = ++version;
      mostrar({ estado: "cargando", mensaje: "Abriendo el acceso a tu instituci�n." });
      try {
        const destino = await sesion.iniciarAcceso();
        if (intento !== version) return false;
        navegar(destino);
        return true;
      } catch {
        if (intento === version) error();
        return false;
      } finally {
        if (intento === version) ocupada = false;
      }
    },

    async completar(direccion) {
      if (ocupada) return false;
      ocupada = true;
      const intento = ++version;
      mostrar({ estado: "cargando", mensaje: "Comprobando tu acceso." });
      try {
        limpiarRetorno();
        await sesion.completarAcceso(direccion);
        if (intento !== version) return false;
        const datos = await api.obtenerPerfil();
        if (intento !== version) return false;
        const perfil = datos?.usuario;
        if (!perfil || typeof perfil.nombre !== "string" || !perfil.nombre.trim()) throw new Error();
        mostrar({ estado: "autenticada", mensaje: "Tu sesi�n est� activa.", perfil });
        return true;
      } catch {
        if (intento === version) {
          try { sesion.cerrarSesion(); } catch {}
          error();
        }
        return false;
      } finally {
        if (intento === version) ocupada = false;
      }
    },

    salir() {
      version++;
      ocupada = false;
      mostrar({ estado: "cargando", mensaje: "Cerrando tu sesi�n." });
      try {
        navegar(sesion.cerrarSesion());
        return true;
      } catch {
        error();
        return false;
      }
    }
  };
}
