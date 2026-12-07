const mensajes = {
  400: "Los datos de la consulta no son validos.",
  401: "Inicia sesion nuevamente para continuar.",
  403: "No tienes permiso para consultar esta informacion.",
  404: "La informacion solicitada no esta disponible.",
  429: "Hay demasiadas solicitudes. Intentalo de nuevo en unos momentos."
};

export class ErrorApi extends Error {
  constructor(estado) {
    super(mensajes[estado] || "No se pudo consultar el LMS. Intentalo nuevamente.");
    this.name = "ErrorApi";
    this.estado = estado;
  }
}

export function crearClienteApi({ urlBase, obtenerToken, solicitar = globalThis.fetch, permitirLocal = false, esperaMs = 10000 } = {}) {
  let base;
  try {
    base = new URL(urlBase);
  } catch {
    throw new Error("La direccion de la API no es valida.");
  }
  const local = permitirLocal === true && base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname);
  if ((base.protocol !== "https:" && !local) || base.username || base.password || base.search || base.hash ||
      typeof obtenerToken !== "function" || typeof solicitar !== "function" ||
      !Number.isInteger(esperaMs) || esperaMs < 1 || esperaMs > 30000) {
    throw new Error("La configuracion de acceso a la API no es valida.");
  }
  const prefijo = base.pathname.replace(/\/+$/, "");
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  async function consultar(ruta, despues = null, { metodo = "GET", contenido, sinContenido = false } = {}) {
    if (despues !== null && (typeof despues !== "string" || !uuid.test(despues))) throw new ErrorApi(400);
    const destino = new URL(base);
    destino.pathname = `${prefijo}${ruta}`;
    if (despues !== null) destino.searchParams.set("despues", despues);
    let token;
    try {
      token = await obtenerToken();
    } catch {
      throw new ErrorApi(401);
    }
    if (typeof token !== "string" || !token || token.length > 16384 || /\s/.test(token)) throw new ErrorApi(401);
    let respuesta;
    try {
      respuesta = await solicitar(destino.href, {
        method: metodo,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(contenido === undefined ? {} : { "Content-Type": "application/json" }) },
        ...(contenido === undefined ? {} : { body: JSON.stringify(contenido) }),
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(esperaMs)
      });
    } catch {
      throw new ErrorApi(0);
    }
    if (!respuesta.ok) throw new ErrorApi(respuesta.status);
    if (sinContenido) {
      if (respuesta.status !== 204) throw new ErrorApi(502);
      return {};
    }
    try {
      if (!/^application\/json(?:\s*;|$)/i.test(respuesta.headers.get("content-type") || "")) throw new Error();
      const datos = await respuesta.json();
      if (!datos || typeof datos !== "object" || Array.isArray(datos)) throw new Error();
      return datos;
    } catch {
      throw new ErrorApi(502);
    }
  }

  function guardarPreguntaDocente(cursoId, evaluacionId, pregunta, preguntaId = null) {
      if ((preguntaId !== null && (typeof preguntaId !== "string" || !uuid.test(preguntaId))) || ![cursoId, evaluacionId].every(v => typeof v === "string" && uuid.test(v)) || !pregunta || typeof pregunta.enunciado !== "string" ||
          !pregunta.enunciado.trim() || pregunta.enunciado.length > 4000 || !Number.isInteger(pregunta.orden) || pregunta.orden < 1 || pregunta.orden > 2147483647 ||
          typeof pregunta.puntaje !== "number" || !Number.isFinite(pregunta.puntaje) || pregunta.puntaje <= 0 || pregunta.puntaje > 99999.99 || Number(pregunta.puntaje.toFixed(2)) !== pregunta.puntaje ||
          !Array.isArray(pregunta.opciones) || pregunta.opciones.length < 2 || pregunta.opciones.length > 6 ||
          pregunta.opciones.some(o => !o || typeof o.texto !== "string" || !o.texto.trim() || o.texto.length > 2000 || typeof o.correcta !== "boolean") ||
          pregunta.opciones.filter(o => o.correcta).length !== 1 || new Set(pregunta.opciones.map(o => o.texto.trim().toLowerCase())).size !== pregunta.opciones.length) return Promise.reject(new ErrorApi(400));
      const { enunciado, orden, puntaje } = pregunta;
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/preguntas${preguntaId ? `/${preguntaId}` : ""}`, null, { metodo: preguntaId ? "PUT" : "POST",
        contenido: { enunciado, orden, puntaje, opciones: pregunta.opciones.map(({ texto, correcta }) => ({ texto, correcta })) } });
  }

  return {
    adjuntos(cursoId, tareaId, { archivoId = null, accion = "listar", metadatos, despues = null } = {}) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor)) ||
          (archivoId !== null && (typeof archivoId !== "string" || !uuid.test(archivoId)))) return Promise.reject(new ErrorApi(400));
      const ruta = `/api/archivos/cursos/${cursoId}/tareas/${tareaId}/mi-entrega`;
      if (accion === "listar") return consultar(ruta, despues);
      if (accion === "registrar") {
        if (!metadatos || typeof metadatos.nombre_original !== "string" || !metadatos.nombre_original.trim() ||
            metadatos.nombre_original.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(metadatos.nombre_original) ||
            typeof metadatos.tipo_contenido !== "string" || metadatos.tipo_contenido.length > 255 ||
            !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(metadatos.tipo_contenido) ||
            !Number.isSafeInteger(metadatos.tamano_bytes) || metadatos.tamano_bytes < 1) return Promise.reject(new ErrorApi(400));
        const { nombre_original, tipo_contenido, tamano_bytes } = metadatos;
        return consultar(ruta, null, { metodo: "POST", contenido: { nombre_original, tipo_contenido, tamano_bytes } });
      }
      if (archivoId && accion === "descarga") return consultar(`${ruta}/${archivoId}/descarga`);
      if (!archivoId || !["carga", "confirmacion"].includes(accion)) return Promise.reject(new ErrorApi(400));
      return consultar(`${ruta}/${archivoId}/${accion}`, null, { metodo: accion === "carga" ? "POST" : "PUT", contenido: {} });
    },
    actualizarNombre(nombre) {
      if (typeof nombre !== "string" || !nombre.trim() || nombre.trim().length > 200) return Promise.reject(new ErrorApi(400));
      return consultar("/api/usuarios/perfil", null, { metodo: "PATCH", contenido: { nombre: nombre.trim() } });
    },
    obtenerPerfil: () => consultar("/api/usuarios/perfil"),
    cargarMaterial(cursoId, { accion, archivoId = null, metadatos } = {}) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId)) return Promise.reject(new ErrorApi(400));
      const ruta = `/api/archivos/cursos/${cursoId}`;
      if (accion === "registrar") {
        if (!metadatos || typeof metadatos.nombre_original !== "string" || !metadatos.nombre_original.trim() || metadatos.nombre_original.length > 255 || /[\u0000-\u001f\u007f/\\]/.test(metadatos.nombre_original) ||
            typeof metadatos.tipo_contenido !== "string" || metadatos.tipo_contenido.length > 255 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(metadatos.tipo_contenido) ||
            !Number.isSafeInteger(metadatos.tamano_bytes) || metadatos.tamano_bytes < 1) return Promise.reject(new ErrorApi(400));
        const { nombre_original, tipo_contenido, tamano_bytes } = metadatos;
        return consultar(ruta, null, { metodo: "POST", contenido: { nombre_original, tipo_contenido, tamano_bytes } });
      }
      if (typeof archivoId !== "string" || !uuid.test(archivoId) || !["carga", "confirmacion"].includes(accion)) return Promise.reject(new ErrorApi(400));
      return consultar(`${ruta}/${archivoId}/${accion}`, null, { metodo: accion === "carga" ? "POST" : "PUT", contenido: {} });
    },
    eliminarPregunta(cursoId, evaluacionId, preguntaId) {
      if (![cursoId, evaluacionId, preguntaId].every(v => typeof v === "string" && uuid.test(v))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/preguntas/${preguntaId}`, null, { metodo: "DELETE" });
    },
    publicarEvaluacion(cursoId, evaluacionId) {
      if (![cursoId, evaluacionId].every(v => typeof v === "string" && uuid.test(v))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/publicacion`, null, { metodo: "PUT", contenido: { publicada: true } });
    },
    listarPreguntasDocente(cursoId, evaluacionId, despues = null) {
      if (![cursoId, evaluacionId].every(v => typeof v === "string" && uuid.test(v))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/preguntas`, despues);
    },
    agregarPregunta: (cursoId, evaluacionId, pregunta) => guardarPreguntaDocente(cursoId, evaluacionId, pregunta),
    editarPregunta(cursoId, evaluacionId, preguntaId, pregunta) {
      if (typeof preguntaId !== "string" || !uuid.test(preguntaId)) return Promise.reject(new ErrorApi(400));
      return guardarPreguntaDocente(cursoId, evaluacionId, pregunta, preguntaId);
    },
    guardarEvaluacion(cursoId, evaluacionId, titulo, descripcion, apertura, cierre) {
      const horario = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
      if (typeof cursoId !== "string" || !uuid.test(cursoId) || (evaluacionId !== null && (typeof evaluacionId !== "string" || !uuid.test(evaluacionId))) ||
          typeof titulo !== "string" || !titulo.trim() || titulo.trim().length > 200 || typeof descripcion !== "string" || descripcion.length > 4000 ||
          !horario(apertura) || !horario(cierre) || Date.parse(cierre) <= Date.parse(apertura)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}${evaluacionId ? `/${evaluacionId}` : ""}`, null,
        { metodo: evaluacionId ? "PUT" : "POST", contenido: { titulo, descripcion, abre_en: apertura, cierra_en: cierre } });
    },
    guardarClase(cursoId, claseId, titulo, descripcion, inicio, fin) {
      const horario = valor => typeof valor === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(valor) && Number.isFinite(Date.parse(valor));
      if (typeof cursoId !== "string" || !uuid.test(cursoId) || (claseId !== null && (typeof claseId !== "string" || !uuid.test(claseId))) ||
          typeof titulo !== "string" || !titulo.trim() || titulo.trim().length > 200 || typeof descripcion !== "string" || descripcion.length > 4000 ||
          !horario(inicio) || !horario(fin) || Date.parse(fin) <= Date.parse(inicio)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/academico/cursos/${cursoId}/clases${claseId ? `/${claseId}` : ""}`, null,
        { metodo: claseId ? "PUT" : "POST", contenido: { titulo, descripcion, inicio, fin } });
    },
    retirarParticipante(cursoId, usuarioId) {
      if (![cursoId, usuarioId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/academico/cursos/${cursoId}/participantes/${usuarioId}`, null, { metodo: "DELETE", sinContenido: true });
    },
    cambiarRolesUsuario(usuarioId, roles) {
      if (typeof usuarioId !== "string" || !uuid.test(usuarioId) || !Array.isArray(roles) || roles.length > 2 || roles.some(r => !["docentes", "estudiantes"].includes(r)) || new Set(roles).size !== roles.length) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/usuarios/${usuarioId}/roles`, null, { metodo: "PUT", contenido: { roles: [...roles] } });
    },
    cambiarEstadoUsuario(usuarioId, activo) {
      if (typeof usuarioId !== "string" || !uuid.test(usuarioId) || typeof activo !== "boolean") return Promise.reject(new ErrorApi(400));
      return consultar(`/api/usuarios/${usuarioId}/estado`, null, { metodo: "PUT", contenido: { activo } });
    },
    consultarUsuario(usuarioId) {
      if (typeof usuarioId !== "string" || !uuid.test(usuarioId)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/usuarios/${usuarioId}`);
    },
    listarUsuarios: (despues = null) => consultar("/api/usuarios", despues),
    inscribirParticipante(cursoId, usuarioId, rol) {
      if (![cursoId, usuarioId].every(valor => typeof valor === "string" && uuid.test(valor)) || !["estudiantes", "docentes"].includes(rol)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/academico/cursos/${cursoId}/participantes/${usuarioId}`, null, { metodo: "PUT", contenido: { rol } });
    },
    crearCurso(codigo, nombre, descripcion) {
      if (typeof codigo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(codigo.trim()) ||
          typeof nombre !== "string" || !nombre.trim() || nombre.trim().length > 200 || typeof descripcion !== "string" || descripcion.length > 4000) return Promise.reject(new ErrorApi(400));
      return consultar("/api/academico/cursos", null, { metodo: "POST", contenido: { codigo, nombre, descripcion } });
    },
    editarTarea(cursoId, tareaId, titulo, descripcion, fechaLimite) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor)) || typeof titulo !== "string" || !titulo.trim() || titulo.trim().length > 200 ||
          typeof descripcion !== "string" || descripcion.length > 10000 || typeof fechaLimite !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(fechaLimite) || !Number.isFinite(Date.parse(fechaLimite))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}`, null,
        { metodo: "PUT", contenido: { titulo, descripcion, fecha_limite: fechaLimite } });
    },
    crearTarea(cursoId, titulo, descripcion, fechaLimite) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof titulo !== "string" || !titulo.trim() || titulo.trim().length > 200 ||
          typeof descripcion !== "string" || descripcion.length > 10000 || typeof fechaLimite !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fechaLimite) || !Number.isFinite(Date.parse(fechaLimite))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}`, null, { metodo: "POST", contenido: { titulo, descripcion, fecha_limite: fechaLimite } });
    },
    publicarTarea(cursoId, tareaId) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/publicacion`, null, { metodo: "PUT", contenido: { publicada: true } });
    },
    listarResultados(cursoId, evaluacionId, despues = null) {
      if (![cursoId, evaluacionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/resultados`, despues);
    },
    listarAdjuntosRevision(cursoId, tareaId, entregaId, despues = null) {
      if (![cursoId, tareaId, entregaId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/archivos/cursos/${cursoId}/tareas/${tareaId}/entregas/${entregaId}`, despues);
    },
    descargarAdjuntoRevision(cursoId, tareaId, entregaId, archivoId) {
      if (![cursoId, tareaId, entregaId, archivoId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/archivos/cursos/${cursoId}/tareas/${tareaId}/entregas/${entregaId}/archivos/${archivoId}/descarga`);
    },
    calificarEntrega(cursoId, tareaId, entregaId, porcentaje, retroalimentacion) {
      if (![cursoId, tareaId, entregaId].every(valor => typeof valor === "string" && uuid.test(valor)) ||
          typeof porcentaje !== "number" || !Number.isFinite(porcentaje) || porcentaje < 0 || porcentaje > 100 || Number(porcentaje.toFixed(2)) !== porcentaje ||
          typeof retroalimentacion !== "string" || retroalimentacion.length > 4000) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/entregas/${entregaId}/calificacion`, null,
        { metodo: "PUT", contenido: { porcentaje, retroalimentacion } });
    },
    listarEntregas(cursoId, tareaId, despues = null) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/entregas`, despues);
    },
    gestionarSesion(cursoId, claseId, accion) {
      if (![cursoId, claseId].every(valor => typeof valor === "string" && uuid.test(valor)) || !["programar", "iniciar", "finalizar"].includes(accion)) return Promise.reject(new ErrorApi(400));
      const sufijo = { programar: "", iniciar: "/inicio", finalizar: "/finalizacion" }[accion];
      return consultar(`/api/streaming/cursos/${cursoId}/clases/${claseId}/sesion${sufijo}`, null, { metodo: "POST", contenido: {} });
    },
    listarNotificaciones: (despues = null) => consultar("/api/notificaciones", despues),
    marcarNotificacionLeida(id) {
      if (typeof id !== "string" || !uuid.test(id)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/notificaciones/${id}/lectura`, null, { metodo: "PUT", contenido: {} });
    },
    reproducirSesion(cursoId, claseId) {
      if (![cursoId, claseId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/streaming/cursos/${cursoId}/clases/${claseId}/sesion/reproduccion`);
    },
    consultarSesion(cursoId, claseId) {
      if (![cursoId, claseId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/streaming/cursos/${cursoId}/clases/${claseId}/sesion`);
    },
    guardarRespuesta(cursoId, evaluacionId, preguntaId, opcionId) {
      if (![cursoId, evaluacionId, preguntaId, opcionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/mi-intento/respuestas/${preguntaId}`, null,
        { metodo: "PUT", contenido: { opcion_id: opcionId } });
    },
    finalizarIntento(cursoId, evaluacionId) {
      if (![cursoId, evaluacionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/mi-intento/finalizacion`, null, { metodo: "PUT", contenido: {} });
    },
    iniciarIntento(cursoId, evaluacionId) {
      if (![cursoId, evaluacionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/mi-intento`, null, { metodo: "POST" });
    },
    consultarPreguntasIntento(cursoId, evaluacionId, despues = null) {
      if (![cursoId, evaluacionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/mi-intento/preguntas`, despues);
    },
    consultarResultado(cursoId, evaluacionId) {
      if (![cursoId, evaluacionId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}/${evaluacionId}/mi-intento/resultado`);
    },
    listarEvaluaciones(cursoId, despues = null) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/evaluaciones/cursos/${cursoId}`, despues);
    },
    listarCursos: (despues = null) => consultar("/api/academico/cursos", despues),
    listarTareas(cursoId, despues = null) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}`, despues);
    },
    listarMateriales(cursoId, despues = null) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/archivos/cursos/${cursoId}`, despues);
    },
    descargarMaterial(cursoId, archivoId) {
      if (![cursoId, archivoId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/archivos/cursos/${cursoId}/${archivoId}/descarga`);
    },
    consultarEntrega(cursoId, tareaId) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/mi-entrega`);
    },
    consultarCalificacion(cursoId, tareaId) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor))) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/mi-calificacion`);
    },
    guardarEntrega(cursoId, tareaId, contenido) {
      if (![cursoId, tareaId].every(valor => typeof valor === "string" && uuid.test(valor)) ||
          typeof contenido !== "string" || !contenido.trim() || contenido.length > 20000) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/tareas/cursos/${cursoId}/${tareaId}/mi-entrega`, null, { metodo: "PUT", contenido: { contenido } });
    },
    listarClases(cursoId, despues = null) {
      if (typeof cursoId !== "string" || !uuid.test(cursoId)) return Promise.reject(new ErrorApi(400));
      return consultar(`/api/academico/cursos/${cursoId}/clases`, despues);
    }
  };
}
