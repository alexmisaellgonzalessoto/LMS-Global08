import { fechaPeruAIso } from "./gestion_tareas.js";

export function crearGestionEvaluaciones({ api, mostrar, alCambiar = () => {}, alPerderAcceso = () => {}, reloj = Date.now }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const peru = valor => new Date(Date.parse(valor) - 18000000).toISOString().slice(0, 16);
  let cursoId = null, evaluacion = null, ocupada = false, incierta = false, version = 0;
  let borrador = { titulo: "", descripcion: "", abre_en: "", cierra_en: "" };
  const cambios = () => !evaluacion || borrador.titulo.trim() !== evaluacion.titulo || borrador.descripcion.trim() !== evaluacion.descripcion || borrador.abre_en !== peru(evaluacion.abre_en) || borrador.cierra_en !== peru(evaluacion.cierra_en);
  function publicar(mensaje) {
    mostrar({ activa: cursoId !== null, ocupada, incierta, mensaje, borrador: { ...borrador }, evaluacion: evaluacion ? { ...evaluacion } : null,
      puedeGuardar: !!cursoId && !ocupada && !incierta && cambios() });
  }
  function limpiar() {
    version++; cursoId = evaluacion = null; ocupada = incierta = false; borrador = { titulo: "", descripcion: "", abre_en: "", cierra_en: "" }; publicar("");
  }
  return {
    limpiar,
    abrir(id, roles, existente = null) {
      if (!uuid(id) || !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return false; }
      if (ocupada) return false;
      if (existente && (existente.publicada !== false || Date.parse(existente.abre_en) <= reloj() || !uuid(existente.id) || typeof existente.titulo !== "string" || !existente.titulo.trim() || typeof existente.descripcion !== "string" ||
          !Number.isFinite(Date.parse(existente.abre_en)) || !Number.isFinite(Date.parse(existente.cierra_en)) || Date.parse(existente.cierra_en) <= Date.parse(existente.abre_en))) return false;
      if (cursoId === id && !existente && !evaluacion) { publicar("Continua con los datos de la evaluacion."); return true; }
      limpiar(); cursoId = id;
      if (existente) {
        evaluacion = { id: existente.id, titulo: existente.titulo, descripcion: existente.descripcion, abre_en: existente.abre_en, cierra_en: existente.cierra_en, publicada: false };
        borrador = { titulo: evaluacion.titulo, descripcion: evaluacion.descripcion, abre_en: peru(evaluacion.abre_en), cierra_en: peru(evaluacion.cierra_en) };
      }
      publicar("Indica los datos y el horario de la evaluacion en hora de Peru (UTC-5)."); return true;
    },
    editar(datos) {
      if (!cursoId || ocupada || incierta || typeof datos?.titulo !== "string" || datos.titulo.length > 200 || typeof datos.descripcion !== "string" || datos.descripcion.length > 4000 ||
          typeof datos.abre_en !== "string" || typeof datos.cierra_en !== "string") return false;
      borrador = { titulo: datos.titulo, descripcion: datos.descripcion, abre_en: datos.abre_en, cierra_en: datos.cierra_en };
      publicar("Revisa los cambios antes de guardar la evaluacion."); return true;
    },
    async guardar() {
      if (!cursoId || ocupada || incierta || !cambios()) return false;
      const abre_en = evaluacion && borrador.abre_en === peru(evaluacion.abre_en) ? evaluacion.abre_en : fechaPeruAIso(borrador.abre_en);
      const cierra_en = evaluacion && borrador.cierra_en === peru(evaluacion.cierra_en) ? evaluacion.cierra_en : fechaPeruAIso(borrador.cierra_en);
      if (!borrador.titulo.trim() || !abre_en || !cierra_en || Date.parse(cierra_en) <= Date.parse(abre_en) || Date.parse(abre_en) <= reloj() || (evaluacion && Date.parse(evaluacion.abre_en) <= reloj())) { publicar("Indica un titulo, una apertura futura y un cierre posterior a la apertura."); return false; }
      const actual = version;
      ocupada = incierta = true; publicar("Guardando la evaluacion.");
      try {
        const datos = await api.guardarEvaluacion(cursoId, evaluacion?.id || null, borrador.titulo, borrador.descripcion, abre_en, cierra_en);
        if (actual !== version) return false;
        const c = datos?.evaluacion;
        if (!c || !uuid(c.id) || (evaluacion && c.id !== evaluacion.id) || c.curso_id !== cursoId || c.publicada !== false || c.titulo !== borrador.titulo.trim() || c.descripcion !== borrador.descripcion.trim() ||
            Date.parse(c.abre_en) !== Date.parse(abre_en) || Date.parse(c.cierra_en) !== Date.parse(cierra_en)) throw new Error();
        evaluacion = { id: c.id, titulo: c.titulo, descripcion: c.descripcion, abre_en: c.abre_en, cierra_en: c.cierra_en, publicada: false };
        borrador = { titulo: c.titulo, descripcion: c.descripcion, abre_en: peru(c.abre_en), cierra_en: peru(c.cierra_en) };
        ocupada = incierta = false; publicar("Evaluacion guardada y confirmada. El listado se ha actualizado.");
        try { alCambiar(); } catch {} return true;
      } catch (error) {
        if (actual !== version) return false;
        if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
        if ([400, 404, 409, 413, 415].includes(error?.estado)) incierta = false;
        ocupada = false; publicar(incierta ? "No se pudo confirmar el cambio. Actualiza las evaluaciones y abre la evaluacion registrada antes de repetirlo."
          : "No se pudo guardar la evaluacion. Revisa los datos y los permisos del curso."); return false;
      } finally { if (actual === version) ocupada = false; }
    }
  };
}
