import { validarCarga } from "./control_adjuntos.js";

export function crearCargaMateriales({ api, mostrar, solicitar = fetch, alActualizar = () => {}, alPerderAcceso = () => {} }) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  let seleccion = null, pendiente = null, ocupada = false, version = 0, cancelacion = null;
  let mensaje = "";
  let registroIncierto = false;
  function publicar(texto) { mensaje = texto; mostrar({ activa: seleccion !== null, ocupada, registroIncierto, pendiente: pendiente ? { ...pendiente } : null, mensaje }); }
  function limpiar() { version++; cancelacion?.abort(); seleccion = pendiente = null; ocupada = registroIncierto = false; publicar(""); }
  function interpretar(a) {
    if (!a || !uuid(a.id) || (Object.hasOwn(a, "curso_id") && a.curso_id !== seleccion.cursoId) || typeof a.nombre_original !== "string" || !a.nombre_original.trim() || a.nombre_original.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(a.nombre_original) ||
        typeof a.tipo_contenido !== "string" || a.tipo_contenido.length > 255 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(a.tipo_contenido) ||
        typeof a.tamano_bytes !== "string" || !/^[1-9][0-9]*$/.test(a.tamano_bytes) || !Number.isSafeInteger(Number(a.tamano_bytes)) || !["pendiente", "disponible"].includes(a.estado)) throw new Error();
    return { id: a.id, nombre_original: a.nombre_original, tipo_contenido: a.tipo_contenido, tamano_bytes: a.tamano_bytes, estado: a.estado };
  }
  async function ejecutar(operacion) {
    if (!seleccion || ocupada) return false;
    const actual = version; ocupada = true; publicar("Procesando el archivo del curso.");
    try { await operacion(() => actual === version); return actual === version; }
    catch (error) {
      if (actual !== version) return false;
      if ([401, 403].includes(error?.estado)) { limpiar(); try { alPerderAcceso(error.estado); } catch {} return false; }
      if ([400, 404, 409, 413, 415].includes(error?.estado)) registroIncierto = false;
      publicar(pendiente ? "No se pudo confirmar la carga. Comprueba primero el archivo pendiente; si no existe, puedes reintentar con el mismo archivo."
        : "No se pudo confirmar el registro. Actualiza los materiales antes de intentar crear otro registro."); return false;
    } finally { if (actual === version) { ocupada = false; publicar(mensaje); } }
  }
  async function confirmar(vigente) {
    const datos = await api.cargarMaterial(seleccion.cursoId, { accion: "confirmacion", archivoId: pendiente.id });
    if (!vigente()) return;
    const archivo = interpretar(datos?.archivo);
    if (archivo.id !== pendiente.id || archivo.estado !== "disponible" || archivo.nombre_original !== pendiente.nombre_original ||
        archivo.tipo_contenido !== pendiente.tipo_contenido || archivo.tamano_bytes !== pendiente.tamano_bytes) throw new Error();
    pendiente = null; publicar("Material cargado y confirmado. Ya esta disponible en el curso.");
    try { alActualizar(); } catch {}
  }
  return {
    limpiar,
    abrir(cursoId, institucionId, roles) {
      if (![cursoId, institucionId].every(uuid) || !Array.isArray(roles) || !roles.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) { limpiar(); return false; }
      if (seleccion?.cursoId === cursoId && seleccion.institucionId === institucionId) return true;
      limpiar(); seleccion = { cursoId, institucionId }; publicar("Selecciona un archivo para agregarlo a los materiales del curso."); return true;
    },
    comprobar(archivo = null) {
      if (!seleccion || ocupada) return Promise.resolve(false);
      if (archivo) {
        let a; try { a = interpretar(archivo); } catch { return Promise.resolve(false); }
        if (a.estado !== "pendiente" || (pendiente && pendiente.id !== a.id)) return Promise.resolve(false);
        pendiente = a;
        registroIncierto = false;
      }
      return pendiente ? ejecutar(confirmar) : Promise.resolve(false);
    },
    subir(archivo) {
      if (!seleccion || ocupada || registroIncierto || !(archivo instanceof Blob) || typeof archivo.name !== "string" || !archivo.name.trim() || archivo.name.trim().length > 255 || /[\u0000-\u001f\u007f/\\]/.test(archivo.name) || !Number.isSafeInteger(archivo.size) || archivo.size < 1) return Promise.resolve(false);
      const tipo = archivo.type || "application/octet-stream";
      if (pendiente && (pendiente.nombre_original !== archivo.name.trim() || pendiente.tipo_contenido !== tipo || pendiente.tamano_bytes !== String(archivo.size))) {
        publicar("Para reintentar, selecciona el mismo archivo pendiente por nombre, tipo y tamano."); return Promise.resolve(false);
      }
      return ejecutar(async vigente => {
        if (!pendiente) {
          registroIncierto = true;
          const datos = await api.cargarMaterial(seleccion.cursoId, { accion: "registrar", metadatos: { nombre_original: archivo.name, tipo_contenido: tipo, tamano_bytes: archivo.size } });
          if (!vigente()) return;
          const a = interpretar(datos?.archivo);
          if (a.estado !== "pendiente" || a.nombre_original !== archivo.name.trim() || a.tipo_contenido !== tipo || a.tamano_bytes !== String(archivo.size)) throw new Error();
          pendiente = a;
          registroIncierto = false;
        }
        const datos = await api.cargarMaterial(seleccion.cursoId, { accion: "carga", archivoId: pendiente.id });
        if (!vigente()) return;
        const destino = validarCarga(datos?.carga, seleccion, pendiente.id, archivo, "cursos");
        cancelacion = new AbortController();
        const respuesta = await solicitar(destino, { method: "PUT", body: archivo, headers: { "Content-Type": tipo, "If-None-Match": "*" },
          credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
          signal: AbortSignal.any([cancelacion.signal, AbortSignal.timeout(300000)]) });
        if (!vigente()) return;
        if (!respuesta.ok && respuesta.status !== 412) throw new Error();
        await confirmar(vigente);
      });
    }
  };
}
