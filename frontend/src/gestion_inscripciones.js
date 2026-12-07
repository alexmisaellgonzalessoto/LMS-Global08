export function crearGestionInscripciones({ api, mostrar, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  let curso = null, usuarios = [], siguiente = null, iniciada = false, ocupada = false, seleccion = null, version = 0;
  let ultima = { estado: "inactiva", mensaje: "" };
  function publicar(estado, mensaje) {
    ultima = { estado, mensaje };
    mostrar({ activa: curso !== null, curso: curso ? { ...curso } : null, usuarios: usuarios.map(u => ({ ...u })), siguiente, ocupada,
      seleccion: seleccion ? { ...seleccion } : null, estado, mensaje });
  }
  function limpiar() { version++; curso = seleccion = null; usuarios = []; siguiente = null; iniciada = ocupada = false; publicar("inactiva", ""); }
  async function ejecutar(operacion) {
    if (!curso || ocupada) return false;
    const actual = version; ocupada = true; publicar("cargando", "Procesando la consulta de inscripciones.");
    try { await operacion(() => actual === version); return actual === version; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      publicar("error", error?.estado === 409 ? "El curso y el usuario deben estar activos, y el usuario debe tener el rol elegido."
        : error?.estado === 404 ? "El curso o el usuario no estan disponibles para tu cuenta."
        : "No se pudo confirmar la solicitud. No se ha repetido automaticamente la operacion."); return false;
    } finally { if (actual === version) { ocupada = false; publicar(ultima.estado, ultima.mensaje); } }
  }
  function cargar() {
    if (iniciada && siguiente === null) return Promise.resolve(false);
    return ejecutar(async vigente => {
      const datos = await api.listarUsuarios(siguiente); if (!vigente()) return;
      if (!Array.isArray(datos?.usuarios) || datos.usuarios.length > 50 || (datos.siguiente !== null && !uuid(datos.siguiente))) throw new Error();
      let anterior = usuarios.at(-1)?.id || "";
      const pagina = datos.usuarios.map(u => {
        if (!u || !uuid(u.id) || u.id.toLowerCase() <= anterior || typeof u.nombre !== "string" || !u.nombre.trim() || u.nombre.length > 200 ||
            typeof u.correo !== "string" || !u.correo || u.correo.length > 320 || typeof u.activo !== "boolean") throw new Error();
        anterior = u.id.toLowerCase(); return { id: anterior, nombre: u.nombre, correo: u.correo, activo: u.activo };
      });
      if (datos.siguiente !== null && (datos.siguiente.toLowerCase() !== pagina.at(-1)?.id || datos.siguiente === siguiente)) throw new Error();
      usuarios = [...usuarios, ...pagina]; siguiente = datos.siguiente; iniciada = true;
      publicar(usuarios.length ? "lista" : "vacia", usuarios.length ? "Elige un usuario activo y el rol que tendra en este curso." : "No hay usuarios disponibles en tu institucion.");
    });
  }
  return {
    limpiar, cargar,
    abrir(nuevoCurso, roles) {
      if (!uuid(nuevoCurso?.id) || typeof nuevoCurso.nombre !== "string" || !nuevoCurso.nombre.trim() ||
          !Array.isArray(roles) || !roles.some(r => ["administradores", "responsables_institucion"].includes(r))) { limpiar(); return Promise.resolve(false); }
      if (ocupada) return Promise.resolve(false);
      limpiar(); curso = { id: nuevoCurso.id, nombre: nuevoCurso.nombre }; return cargar();
    },
    elegir(usuarioId, rol) {
      const usuario = usuarios.find(u => u.id === usuarioId && (u.activo || rol === "retirar"));
      if (!curso || ocupada || !usuario || !["docentes", "estudiantes", "retirar"].includes(rol)) return false;
      seleccion = { id: usuario.id, nombre: usuario.nombre, correo: usuario.correo, rol };
      publicar("lista", rol === "retirar"
        ? "Confirma que quieres retirar la inscripcion de este usuario en el curso. Si estaba inscrito, perdera el acceso como participante. Su cuenta y sus entregas se conservan."
        : "Revisa el usuario, el curso y el rol antes de confirmar. Esta accion asigna o cambia su rol en el curso."); return true;
    },
    inscribir(confirmada = false) {
      if (!seleccion || confirmada !== true) return Promise.resolve(false);
      return ejecutar(async vigente => {
        if (seleccion.rol === "retirar") {
          const datos = await api.retirarParticipante(curso.id, seleccion.id); if (!vigente()) return;
          if (!datos || typeof datos !== "object" || Array.isArray(datos) || Object.keys(datos).length) throw new Error();
          const nombre = seleccion.nombre; seleccion = null;
          publicar("lista", `Retiro confirmado: ${nombre} no tiene una inscripcion como participante en ${curso.nombre}.`);
          return;
        }
        const datos = await api.inscribirParticipante(curso.id, seleccion.id, seleccion.rol); if (!vigente()) return;
        const p = datos?.participante;
        if (!p || p.curso_id !== curso.id || p.usuario_id !== seleccion.id || p.rol !== seleccion.rol) throw new Error();
        const nombre = seleccion.nombre, rol = seleccion.rol; seleccion = null;
        publicar("lista", `Inscripcion confirmada: ${nombre}, rol ${rol === "docentes" ? "docente" : "estudiante"} en ${curso.nombre}.`);
      });
    }
  };
}
