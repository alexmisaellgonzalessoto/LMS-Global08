import { fechaPeruAIso } from "./gestion_tareas.js";

export function crearGestionClases({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const peru = valor => new Date(Date.parse(valor) - 18000000).toISOString().slice(0, 16);
  let cursoId = null, clase = null, ocupada = false, incierta = false, version = 0;
  let borrador = { titulo: "", descripcion: "", inicio: "", fin: "" };
  const cambios = () => !clase || borrador.titulo.trim() !== clase.titulo || borrador.descripcion.trim() !== clase.descripcion || borrador.inicio !== peru(clase.inicio) || borrador.fin !== peru(clase.fin);
  function publicar(mensaje) {
    mostrar({ activa: cursoId !== null, ocupada, incierta, mensaje, borrador: { ...borrador }, clase: clase ? { ...clase } : null,
      puedeGuardar: !!cursoId && !ocupada && !incierta && cambios() });
  }
  function limpiar() {
    version++; cursoId = clase = null; ocupada = incierta = false; borrador = { titulo: "", descripcion: "", inicio: "", fin: "" }; publicar("");
  }
  return {
    limpiar,
    abrir(id, roles, existente = null) {
      if (!uuid(id) || !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return false; }
      if (ocupada) return false;
      if (existente && (!uuid(existente.id) || typeof existente.titulo !== "string" || !existente.titulo.trim() || typeof existente.descripcion !== "string" ||
          !Number.isFinite(Date.parse(existente.inicio)) || !Number.isFinite(Date.parse(existente.fin)) || Date.parse(existente.fin) <= Date.parse(existente.inicio))) return false;
      if (cursoId === id && !existente && !clase) { publicar("Continua con los datos de la clase."); return true; }
      limpiar(); cursoId = id;
      if (existente) {
        clase = { id: existente.id, titulo: existente.titulo, descripcion: existente.descripcion, inicio: existente.inicio, fin: existente.fin };
        borrador = { titulo: clase.titulo, descripcion: clase.descripcion, inicio: peru(clase.inicio), fin: peru(clase.fin) };
      }
      publicar("Indica los datos y el horario de la clase en hora de Peru (UTC-5)."); return true;
    },
    editar(datos) {
      if (!cursoId || ocupada || incierta || typeof datos?.titulo !== "string" || datos.titulo.length > 200 || typeof datos.descripcion !== "string" || datos.descripcion.length > 4000 ||
          typeof datos.inicio !== "string" || typeof datos.fin !== "string") return false;
      borrador = { titulo: datos.titulo, descripcion: datos.descripcion, inicio: datos.inicio, fin: datos.fin };
      publicar("Revisa los cambios antes de guardar la clase."); return true;
    },
    async guardar() {
      if (!cursoId || ocupada || incierta || !cambios()) return false;
      const inicio = clase && borrador.inicio === peru(clase.inicio) ? clase.inicio : fechaPeruAIso(borrador.inicio);
      const fin = clase && borrador.fin === peru(clase.fin) ? clase.fin : fechaPeruAIso(borrador.fin);
      if (!borrador.titulo.trim() || !inicio || !fin || Date.parse(fin) <= Date.parse(inicio)) { publicar("Indica un titulo y un horario valido. El fin debe ser posterior al inicio."); return false; }
      const actual = version;
      ocupada = incierta = true; publicar("Guardando la clase.");
      try {
        const datos = await api.guardarClase(cursoId, clase?.id || null, borrador.titulo, borrador.descripcion, inicio, fin);
        if (actual !== version) return false;
        const c = datos?.clase;
        if (!c || !uuid(c.id) || (clase && c.id !== clase.id) || c.curso_id !== cursoId || c.titulo !== borrador.titulo.trim() || c.descripcion !== borrador.descripcion.trim() ||
            Date.parse(c.inicio) !== Date.parse(inicio) || Date.parse(c.fin) !== Date.parse(fin)) throw new Error();
        clase = { id: c.id, titulo: c.titulo, descripcion: c.descripcion, inicio: c.inicio, fin: c.fin };
        borrador = { titulo: c.titulo, descripcion: c.descripcion, inicio: peru(c.inicio), fin: peru(c.fin) };
        ocupada = incierta = false; publicar("Clase guardada y confirmada. El listado se ha actualizado.");
        try { alCambiar(); } catch {} return true;
      } catch (error) {
        if (actual !== version) return false;
        if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
        if ([400, 404, 409, 413, 415].includes(error?.estado)) incierta = false;
        ocupada = false; publicar(incierta ? "No se pudo confirmar el cambio. Actualiza las clases y abre la clase registrada antes de repetirlo."
          : "No se pudo guardar la clase. Revisa los datos y los permisos del curso."); return false;
      } finally { if (actual === version) ocupada = false; }
    }
  };
}
