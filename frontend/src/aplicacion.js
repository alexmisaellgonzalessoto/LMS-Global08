import { crearGestionPerfil } from "./gestion_perfil.js";
import { crearConsultaUsuarios } from "./consulta_usuarios.js";
import { crearSesionCognito } from "./sesion_cognito.js";
import { crearClienteApi } from "./cliente_api.js";
import { crearControlAcceso } from "./control_acceso.js";
import { crearControlCursos } from "./control_cursos.js";
import { crearControlClases } from "./control_clases.js";
import { crearControlTareas } from "./control_tareas.js";
import { crearControlEntrega } from "./control_entrega.js";
import { crearControlCalificacion } from "./control_calificacion.js";
import { crearControlMateriales } from "./control_materiales.js";
import { crearControlAdjuntos } from "./control_adjuntos.js";
import { crearControlEvaluaciones } from "./control_evaluaciones.js";
import { crearControlResultado } from "./control_resultado.js";
import { crearControlIntento } from "./control_intento.js";
import { crearControlSesion } from "./control_sesion.js";
import { crearReproductorClase } from "./reproductor_clase.js";
import { crearControlNotificaciones } from "./control_notificaciones.js";
import { crearGestionSesion } from "./gestion_sesion.js";
import { crearControlRevision } from "./control_revision.js";
import { crearControlRevisionAdjuntos } from "./control_revision_adjuntos.js";
import { crearControlResultadosDocente } from "./control_resultados_docente.js";
import { crearGestionTareas } from "./gestion_tareas.js";
import { crearGestionCursos } from "./gestion_cursos.js";
import { crearGestionInscripciones } from "./gestion_inscripciones.js";
import { crearGestionClases } from "./gestion_clases.js";
import { crearGestionEvaluaciones } from "./gestion_evaluaciones.js";
import { crearGestionPreguntas } from "./gestion_preguntas.js";
import { crearCargaMateriales } from "./carga_materiales.js";

let abrirCurso = () => {};
let cursoVisible = null;
let cursoSeleccionado = null;
let pestanaCurso = "clases";
let perfilActivo = null;
let abrirEntrega = () => {};
let entregaVisible = null;
let descargarMaterial = () => {};
let comprobarMaterial = () => {};
let abrirResultado = () => {};
let abrirIntento = () => {};
let abrirSesion = () => {};
let abrirRevision = () => {};
let abrirResultadosDocente = () => {};
let abrirGestionTarea = () => {};
let abrirGestionClase = () => {};
let abrirGestionEvaluacion = () => {};
let abrirPreguntas = () => {};
let tareaEnEdicion = false;
const seccionesCurso = ["clases", "tareas", "materiales", "evaluaciones"];
const horarioPeru = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "medium", timeStyle: "short" });

const ingresar = document.getElementById("ingresar");
const salir = document.getElementById("salir");
const estado = document.getElementById("estado");
const direccionInicial = window.location.href;
const esRetorno = window.location.pathname === "/acceso/retorno";
if (esRetorno) window.history.replaceState(null, "", "/");

function mostrar(vista) {
  const autenticada = vista.estado === "autenticada";
  perfilActivo = autenticada ? vista.perfil : null;
  document.getElementById("abrir-usuarios").hidden = !autenticada || !perfilActivo?.roles?.some(r => ["administradores", "responsables_institucion"].includes(r));
  document.getElementById("nuevo-curso").hidden = !autenticada || !perfilActivo?.roles?.some(r => ["administradores", "responsables_institucion"].includes(r));
  document.getElementById("contenido").hidden = autenticada;
  document.getElementById("aula").hidden = !autenticada;
  document.querySelector(".saltar").href = autenticada ? "#contenido-aula" : "#contenido";
  document.getElementById("nombre-aula").textContent = vista.perfil?.nombre || "";
  document.title = autenticada ? "Mis cursos | LMS Global08" : "Acceso al aula | LMS Global08";
  estado.textContent = vista.mensaje;
  estado.classList.toggle("estado--error", vista.estado === "error");
  ingresar.disabled = vista.estado === "cargando";
  salir.disabled = vista.estado === "cargando";
  document.getElementById("entrada").hidden = vista.estado === "autenticada";
  document.getElementById("sesion-activa").hidden = vista.estado !== "autenticada";
  document.getElementById("nombre-usuario").textContent = vista.perfil?.nombre || "";
  document.getElementById("titulo-acceso").textContent = vista.estado === "autenticada" ? "Ya estás dentro." : "Continúa donde lo dejaste.";
  document.getElementById("descripcion-acceso").textContent = vista.estado === "autenticada"
    ? "Tu cuenta institucional está lista para acceder al aula."
    : "Ingresa con tu cuenta institucional para acceder a tu espacio de aprendizaje.";
}

function mostrarCursos(vista) {
  const lista = document.getElementById("lista-cursos");
  const elementos = vista.cursos.map(curso => {
    const elemento = document.createElement("li");
    const tarjeta = document.createElement("article");
    tarjeta.className = "tarjeta-curso";
    for (const [etiqueta, clase, texto] of [
      ["p", "codigo-curso", curso.codigo],
      ["h2", "nombre-curso", curso.nombre],
      ["p", "descripcion-curso", curso.descripcion || "Sin descripción."]
    ]) {
      const campo = document.createElement(etiqueta);
      campo.className = clase;
      campo.textContent = texto;
      tarjeta.append(campo);
    }
    const abrir = document.createElement("button");
    abrir.type = "button";
    abrir.className = "boton secundario abrir-curso";
    abrir.textContent = "Abrir curso";
    abrir.dataset.cursoId = curso.id;
    abrir.setAttribute("aria-label", `Abrir ${curso.nombre}`);
    abrir.addEventListener("click", () => { abrirCurso(curso); });
    tarjeta.append(abrir);
    elemento.append(tarjeta);
    return elemento;
  });
  lista.replaceChildren(...elementos);
  lista.setAttribute("aria-busy", String(vista.estado === "cargando"));
  const mensaje = document.getElementById("estado-cursos");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", vista.estado === "error");
  const mas = document.getElementById("mas-cursos");
  mas.hidden = vista.siguiente === null || vista.estado === "error";
  mas.disabled = vista.estado === "cargando";
  const reintentar = document.getElementById("reintentar-cursos");
  reintentar.hidden = vista.estado !== "error";
}

function mostrarClases(vista) {
  const seleccionada = vista.curso !== null;
  cursoSeleccionado = vista.curso;
  document.getElementById("nueva-clase").hidden = !seleccionada || !perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r));
  document.getElementById("gestionar-inscripciones").hidden = !seleccionada || !perfilActivo?.roles?.some(r => ["administradores", "responsables_institucion"].includes(r));
  if (!seleccionada) pestanaCurso = "clases";
  actualizarPestanas();
  document.getElementById("contenido-aula").hidden = seleccionada;
  document.getElementById("contenido-curso").hidden = !seleccionada;
  document.getElementById("titulo-curso").textContent = vista.curso?.nombre || "";
  document.getElementById("codigo-curso").textContent = vista.curso?.codigo || "";
  const lista = document.getElementById("lista-clases");
  lista.replaceChildren(...vista.clases.map(clase => {
    const elemento = document.createElement("li");
    elemento.className = "tarjeta-clase";
    const titulo = document.createElement("h2");
    titulo.textContent = clase.titulo;
    const horario = document.createElement("p");
    horario.className = "horario-clase";
    const inicio = document.createElement("time");
    inicio.dateTime = clase.inicio;
    inicio.textContent = horarioPeru.format(new Date(clase.inicio));
    const fin = document.createElement("time");
    fin.dateTime = clase.fin;
    fin.textContent = horarioPeru.format(new Date(clase.fin));
    horario.append(inicio, " a ", fin);
    const descripcion = document.createElement("p");
    descripcion.className = "descripcion-curso";
    descripcion.textContent = clase.descripcion || "Sin descripción.";
    elemento.append(titulo, horario, descripcion);
    const sesion = document.createElement("button");
    sesion.type = "button";
    sesion.className = "boton secundario";
    sesion.textContent = "Consultar sesion en vivo";
    sesion.setAttribute("aria-label", `Consultar sesion en vivo de ${clase.titulo}`);
    sesion.addEventListener("click", () => { abrirSesion(clase); });
    elemento.append(sesion);
    if (perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) {
      const editar = document.createElement("button"); editar.type = "button"; editar.className = "boton secundario";
      editar.textContent = "Editar clase"; editar.setAttribute("aria-label", `Editar clase ${clase.titulo}`);
      editar.addEventListener("click", () => { abrirGestionClase(clase); }); elemento.append(editar);
    }
    return elemento;
  }));
  lista.setAttribute("aria-busy", String(vista.estado === "cargando"));
  const mensaje = document.getElementById("estado-clases");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", ["error", "no_disponible"].includes(vista.estado));
  const mas = document.getElementById("mas-clases");
  mas.hidden = vista.siguiente === null || vista.estado === "error";
  mas.disabled = vista.estado === "cargando";
  document.getElementById("reintentar-clases").hidden = vista.estado !== "error";
  if (seleccionada) {
    document.title = `${vista.curso.nombre} | LMS Global08`;
    document.querySelector(".saltar").href = "#contenido-curso";
    if (cursoVisible !== vista.curso.id) document.getElementById("titulo-curso").focus();
  } else if (!document.getElementById("aula").hidden) {
    document.title = "Mis cursos | LMS Global08";
    document.querySelector(".saltar").href = "#contenido-aula";
    if (cursoVisible) document.querySelector(`[data-curso-id="${cursoVisible}"]`)?.focus();
  }
  cursoVisible = vista.curso?.id ?? null;
}

function actualizarPestanas() {
  for (const nombre of seccionesCurso) {
    const activa = pestanaCurso === nombre;
    const boton = document.getElementById(`tab-${nombre}`);
    boton.setAttribute("aria-selected", String(activa));
    boton.tabIndex = activa ? 0 : -1;
    document.getElementById(`panel-${nombre}`).hidden = !activa;
  }
}

function mostrarTareas(vista) {
  document.getElementById("nueva-tarea").hidden = !perfilActivo?.roles?.some(rol => ["docentes", "administradores", "responsables_institucion"].includes(rol));
  const lista = document.getElementById("lista-tareas");
  lista.replaceChildren(...vista.tareas.map(tarea => {
    const elemento = document.createElement("li");
    elemento.className = "tarjeta-clase";
    const publicacion = document.createElement("p");
    publicacion.className = "publicacion-tarea";
    publicacion.textContent = tarea.publicada ? "Publicada" : "Borrador";
    const titulo = document.createElement("h2");
    titulo.textContent = tarea.titulo;
    const limite = document.createElement("p");
    limite.className = "horario-clase";
    const fecha = document.createElement("time");
    fecha.dateTime = tarea.fecha_limite;
    fecha.textContent = horarioPeru.format(new Date(tarea.fecha_limite));
    limite.append("Fecha límite: ", fecha);
    const descripcion = document.createElement("p");
    descripcion.className = "descripcion-curso";
    descripcion.textContent = tarea.descripcion || "Sin descripción.";
    elemento.append(publicacion, titulo, limite, descripcion);
    if (perfilActivo?.roles?.some(rol => ["docentes", "administradores", "responsables_institucion"].includes(rol))) {
      const revisar = document.createElement("button");
      revisar.type = "button"; revisar.className = "boton secundario";
      revisar.textContent = "Revisar entregas";
      revisar.setAttribute("aria-label", `Revisar entregas de ${tarea.titulo}`);
      revisar.addEventListener("click", () => { abrirRevision(tarea); });
      elemento.append(revisar);
      if (!tarea.publicada) {
        const publicar = document.createElement("button"); publicar.type = "button"; publicar.className = "boton secundario";
        publicar.textContent = "Revisar borrador para publicar";
        publicar.addEventListener("click", () => { abrirGestionTarea(tarea); }); elemento.append(publicar);
      }
    }
    if (tarea.publicada && Array.isArray(perfilActivo?.roles) && perfilActivo.roles.includes("estudiantes")) {
      const abrir = document.createElement("button");
      abrir.type = "button";
      abrir.className = "boton secundario abrir-curso";
      abrir.textContent = "Mi entrega";
      abrir.dataset.tareaId = tarea.id;
      abrir.setAttribute("aria-label", `Mi entrega de ${tarea.titulo}`);
      abrir.addEventListener("click", () => { abrirEntrega(tarea); });
      elemento.append(abrir);
    }
    return elemento;
  }));
  lista.setAttribute("aria-busy", String(vista.estado === "cargando"));
  const mensaje = document.getElementById("estado-tareas");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", ["error", "no_disponible"].includes(vista.estado));
  const mas = document.getElementById("mas-tareas");
  mas.hidden = vista.siguiente === null || vista.estado === "error";
  mas.disabled = vista.estado === "cargando";
  document.getElementById("reintentar-tareas").hidden = vista.estado !== "error";
}

function mostrarEvaluaciones(vista) {
  document.getElementById("nueva-evaluacion").hidden = !perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r));
  const lista = document.getElementById("lista-evaluaciones");
  lista.replaceChildren(...vista.evaluaciones.map(evaluacion => {
    const fila = document.createElement("li");
    fila.className = "tarjeta-clase";
    const titulo = document.createElement("h2");
    titulo.textContent = evaluacion.titulo;
    const publicacion = document.createElement("p");
    publicacion.className = "publicacion-tarea";
    publicacion.textContent = evaluacion.publicada ? "Publicada" : "Borrador";
    const descripcion = document.createElement("p");
    descripcion.className = "descripcion-curso";
    descripcion.textContent = evaluacion.descripcion || "Sin descripcion.";
    fila.append(titulo, publicacion, descripcion);
    if (perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) {
      const preguntas = document.createElement("button"); preguntas.type = "button"; preguntas.className = "boton secundario";
      preguntas.textContent = "Preguntas de la evaluacion";
      preguntas.addEventListener("click", () => { abrirPreguntas(evaluacion); }); fila.append(preguntas);
    }
    if (!evaluacion.publicada && perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) {
      const editar = document.createElement("button"); editar.type = "button"; editar.className = "boton secundario";
      editar.textContent = "Editar borrador de evaluacion"; editar.addEventListener("click", () => { abrirGestionEvaluacion(evaluacion); }); fila.append(editar);
    }
    if (evaluacion.publicada && perfilActivo?.roles?.some(rol => ["docentes", "administradores", "responsables_institucion"].includes(rol))) {
      const resultados = document.createElement("button"); resultados.type = "button"; resultados.className = "boton secundario";
      resultados.textContent = "Resultados de estudiantes";
      resultados.setAttribute("aria-label", `Consultar resultados de estudiantes de ${evaluacion.titulo}`);
      resultados.addEventListener("click", () => { abrirResultadosDocente(evaluacion); }); fila.append(resultados);
    }
    if (evaluacion.publicada && perfilActivo?.roles?.includes("estudiantes")) {
      const boton = document.createElement("button");
      boton.type = "button";
      boton.className = "boton secundario";
      boton.textContent = "Consultar mi resultado";
      boton.setAttribute("aria-label", `Consultar mi resultado de ${evaluacion.titulo}`);
      boton.addEventListener("click", () => { abrirResultado(evaluacion); });
      fila.append(boton);
      const iniciar = document.createElement("button");
      iniciar.type = "button";
      iniciar.className = "boton secundario";
      iniciar.textContent = "Iniciar o retomar intento";
      iniciar.setAttribute("aria-label", `Iniciar o retomar intento de ${evaluacion.titulo}`);
      iniciar.addEventListener("click", () => { abrirIntento(evaluacion); });
      fila.append(iniciar);
    }
    for (const [campo, etiqueta] of [["abre_en", "Apertura: "], ["cierra_en", "Cierre: "]]) {
      const parrafo = document.createElement("p");
      parrafo.className = "horario-clase";
      const fecha = document.createElement("time");
      fecha.dateTime = evaluacion[campo];
      fecha.textContent = horarioPeru.format(new Date(evaluacion[campo]));
      parrafo.append(etiqueta, fecha);
      fila.append(parrafo);
    }
    return fila;
  }));
  lista.setAttribute("aria-busy", String(vista.estado === "cargando"));
  const mensaje = document.getElementById("estado-evaluaciones");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", ["error", "no_disponible"].includes(vista.estado));
  const mas = document.getElementById("mas-evaluaciones");
  mas.hidden = vista.siguiente === null || vista.estado === "error";
  mas.disabled = vista.estado === "cargando";
  document.getElementById("reintentar-evaluaciones").hidden = vista.estado !== "error";
}

function mostrarEntrega(vista) {
  const seleccionada = vista.tarea !== null;
  document.getElementById("detalle-entrega").hidden = !seleccionada;
  document.getElementById("listado-tareas").hidden = seleccionada;
  document.getElementById("titulo-entrega").textContent = vista.tarea?.titulo || "";
  document.getElementById("limite-entrega").textContent = seleccionada ? `Fecha límite: ${horarioPeru.format(new Date(vista.tarea.fecha_limite))}` : "";
  const mensaje = document.getElementById("estado-entrega");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", vista.estado === "error");
  document.getElementById("fecha-entrega").textContent = vista.entrega ? `Última entrega registrada: ${horarioPeru.format(new Date(vista.entrega.entregada_en))}` : "";
  const respuesta = document.getElementById("respuesta-entrega");
  if (respuesta.value !== vista.contenido) respuesta.value = vista.contenido;
  respuesta.readOnly = !vista.editable;
  const guardar = document.getElementById("guardar-entrega");
  guardar.disabled = !vista.puedeEnviar;
  guardar.textContent = vista.entrega ? "Actualizar entrega" : "Enviar entrega";
  document.getElementById("consultar-entrega").disabled = ["cargando", "enviando"].includes(vista.estado);
  document.getElementById("cantidad-entrega").textContent = `${vista.contenido.length} / 20 000 caracteres`;
  document.getElementById("ayuda-entrega").textContent = vista.vencida
    ? "El plazo terminó. Puedes consultar la respuesta registrada."
    : "Puedes actualizar tu respuesta hasta la fecha límite. Máximo 20 000 caracteres.";
  if (seleccionada && entregaVisible !== vista.tarea.id) document.getElementById("titulo-entrega").focus();
  if (!seleccionada && entregaVisible && !document.getElementById("panel-tareas").hidden) {
    document.querySelector(`[data-tarea-id="${entregaVisible}"]`)?.focus();
  }
  entregaVisible = vista.tarea?.id ?? null;
}

function mostrarCalificacion(vista) {
  document.getElementById("calificacion-entrega").hidden = !vista.activa;
  const mensaje = document.getElementById("estado-calificacion");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", vista.estado === "error");
  document.getElementById("resultado-calificacion").hidden = vista.calificacion === null;
  document.getElementById("porcentaje-calificacion").textContent = vista.calificacion
    ? `${new Intl.NumberFormat("es-PE", { maximumFractionDigits: 2 }).format(vista.calificacion.porcentaje)} %` : "";
  const fecha = document.getElementById("fecha-calificacion");
  if (vista.calificacion) {
    fecha.dateTime = vista.calificacion.calificada_en;
    fecha.textContent = horarioPeru.format(new Date(vista.calificacion.calificada_en));
  } else {
    fecha.removeAttribute("datetime");
    fecha.textContent = "";
  }
  document.getElementById("retroalimentacion-calificacion").textContent = vista.calificacion
    ? vista.calificacion.retroalimentacion || "Sin comentarios del docente." : "";
  document.getElementById("consultar-calificacion").disabled = !vista.activa || vista.estado === "cargando";
}

function mostrarMateriales(vista) {
  const lista = document.getElementById("lista-materiales");
  lista.replaceChildren(...vista.archivos.map(archivo => {
    const elemento = document.createElement("li");
    elemento.className = "tarjeta-clase";
    const nombre = document.createElement("h2");
    nombre.textContent = archivo.nombre_original;
    const datos = document.createElement("p");
    datos.className = "horario-clase";
    const bytes = Number(archivo.tamano_bytes);
    const divisor = bytes >= 1073741824 ? 1073741824 : bytes >= 1048576 ? 1048576 : bytes >= 1024 ? 1024 : 1;
    const unidad = divisor === 1073741824 ? "GB" : divisor === 1048576 ? "MB" : divisor === 1024 ? "KB" : "B";
    const tamano = new Intl.NumberFormat("es-PE", { maximumFractionDigits: 1 }).format(bytes / divisor);
    const estado = archivo.estado === "disponible" ? "Disponible" : "Pendiente de carga";
    datos.textContent = `${tamano} ${unidad} · ${estado}`;
    const boton = document.createElement("button");
    boton.type = "button";
    boton.className = "boton secundario abrir-curso";
    boton.textContent = vista.descargando === archivo.id ? "Preparando descarga…" : "Descargar material";
    boton.disabled = archivo.estado !== "disponible" || vista.descargando !== null;
    boton.setAttribute("aria-label", `Descargar ${archivo.nombre_original}`);
    boton.addEventListener("click", () => { descargarMaterial(archivo.id); });
    elemento.append(nombre, datos, boton);
    if (archivo.estado === "pendiente" && perfilActivo?.roles?.some(r => ["docentes", "administradores", "responsables_institucion"].includes(r))) {
      const comprobar = document.createElement("button"); comprobar.type = "button"; comprobar.className = "boton secundario";
      comprobar.textContent = "Comprobar carga pendiente"; comprobar.addEventListener("click", () => { comprobarMaterial(archivo); }); elemento.append(comprobar);
    }
    return elemento;
  }));
  lista.setAttribute("aria-busy", String(vista.estado === "cargando"));
  const mensaje = document.getElementById("estado-materiales");
  mensaje.textContent = vista.mensaje;
  mensaje.classList.toggle("estado--error", ["error", "error_descarga", "no_disponible"].includes(vista.estado));
  const mas = document.getElementById("mas-materiales");
  mas.hidden = vista.siguiente === null || vista.estado === "error";
  mas.disabled = vista.estado === "cargando";
  document.getElementById("reintentar-materiales").hidden = vista.estado !== "error";
}

async function prepararAcceso() {
  try {
    const respuesta = await fetch("/configuracion.json", { cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!respuesta.ok) throw new Error();
    const configuracion = await respuesta.json();
    const permitirLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
    const sesion = crearSesionCognito({
      accesoBase: configuracion.acceso_base, clienteId: configuracion.cliente_id,
      origen: window.location.origin, permitirLocal
    });
    const api = crearClienteApi({ urlBase: configuracion.api_base, obtenerToken: sesion.obtenerToken, permitirLocal });
    const miPerfil = crearGestionPerfil({ api, alPerderAcceso: perderAcceso, alCambiar: perfil => {
      perfilActivo = perfil;
      document.getElementById("nombre-aula").textContent = perfil.nombre;
      document.getElementById("nombre-usuario").textContent = perfil.nombre;
      const gestiona = perfil.roles.some(r => ["administradores", "responsables_institucion"].includes(r));
      document.getElementById("abrir-usuarios").hidden = !gestiona;
      document.getElementById("nuevo-curso").hidden = !gestiona;
      if (!gestiona) usuariosAdmin.limpiar();
    }, mostrar: vista => {
      document.getElementById("perfil-aula").hidden = !vista.activa;
      document.getElementById("estado-perfil").textContent = vista.mensaje;
      document.getElementById("campos-perfil").disabled = vista.ocupada || vista.incierto || !vista.perfil;
      document.getElementById("actualizar-perfil").disabled = vista.ocupada;
      document.getElementById("correo-perfil").textContent = vista.perfil?.correo || "";
      const etiquetas = { administradores: "Administrador", responsables_institucion: "Responsable de institucion", docentes: "Docente", estudiantes: "Estudiante" };
      document.getElementById("roles-perfil").textContent = vista.perfil ? "Roles: " + (vista.perfil.roles.map(r => etiquetas[r]).join(", ") || "Sin roles asignados") : "";
      if (vista.perfil && vista.estado === "lista") document.getElementById("nombre-perfil").value = vista.perfil.nombre;
      if (!vista.activa) document.getElementById("nombre-perfil").value = "";
    } });
    document.getElementById("abrir-perfil").addEventListener("click", () => { void miPerfil.abrir(); document.getElementById("titulo-perfil").focus(); });
    document.getElementById("cerrar-perfil").addEventListener("click", () => { miPerfil.limpiar(); document.getElementById("abrir-perfil").focus(); });
    document.getElementById("actualizar-perfil").addEventListener("click", () => { void miPerfil.cargar(); });
    document.getElementById("formulario-perfil").addEventListener("submit", evento => { evento.preventDefault(); void miPerfil.guardar(document.getElementById("nombre-perfil").value); });
    const usuariosAdmin = crearConsultaUsuarios({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("usuarios-aula").hidden = !vista.activa;
      document.getElementById("estado-usuarios").textContent = vista.mensaje;
      document.getElementById("cantidad-usuarios").textContent = vista.usuarios.length + " usuarios consultados";
      document.getElementById("mas-usuarios").hidden = vista.siguiente === null;
      document.getElementById("mas-usuarios").disabled = vista.ocupada;
      document.getElementById("actualizar-usuarios").disabled = vista.ocupada;
      document.getElementById("lista-usuarios").replaceChildren(...vista.usuarios.map(usuario => {
        const fila = document.createElement("li"), texto = document.createElement("p"), boton = document.createElement("button");
        texto.textContent = usuario.nombre + " · " + usuario.correo + " · " + (usuario.activo ? "Activo" : "Inactivo");
        boton.type = "button"; boton.className = "boton secundario"; boton.textContent = "Ver detalle de " + usuario.nombre;
        boton.disabled = vista.ocupada; boton.addEventListener("click", () => { void usuariosAdmin.consultar(usuario.id); });
        fila.append(texto, boton); return fila;
      }));
      const detalle = document.getElementById("detalle-usuario"); detalle.replaceChildren(); detalle.hidden = !vista.detalle;
      if (vista.detalle) {
        const etiquetas = { administradores: "Administrador", responsables_institucion: "Responsable de institucion", docentes: "Docente", estudiantes: "Estudiante" };
        const titulo = document.createElement("h3"); titulo.textContent = vista.detalle.nombre; detalle.append(titulo);
        for (const texto of [vista.detalle.correo, vista.detalle.activo ? "Cuenta activa" : "Cuenta inactiva", "Roles: " + (vista.detalle.roles.map(r => etiquetas[r]).join(", ") || "Sin roles asignados")]) {
          const campo = document.createElement("p"); campo.textContent = texto; detalle.append(campo);
        }
        if (!vista.detalle.roles.some(r => ["administradores", "responsables_institucion"].includes(r))) {
          const boton = document.createElement("button"); boton.type = "button"; boton.className = "boton secundario";
          boton.textContent = vista.detalle.activo ? "Desactivar cuenta" : "Activar cuenta";
          boton.disabled = vista.ocupada || vista.incierto || !!vista.cambio;
          boton.addEventListener("click", () => { usuariosAdmin.prepararCambio(); }); detalle.append(boton);
          const formulario = document.createElement("form"), grupo = document.createElement("fieldset"), leyenda = document.createElement("legend");
          leyenda.textContent = "Roles academicos de la cuenta"; grupo.append(leyenda);
          grupo.disabled = vista.ocupada || vista.incierto || !!vista.cambio;
          const opciones = ["docentes", "estudiantes"].map(rol => {
            const etiqueta = document.createElement("label"), entrada = document.createElement("input");
            entrada.type = "checkbox"; entrada.value = rol; entrada.checked = vista.detalle.roles.includes(rol);
            etiqueta.append(entrada, document.createTextNode(etiquetas[rol])); grupo.append(etiqueta); return entrada;
          });
          const guardar = document.createElement("button"); guardar.type = "submit"; guardar.className = "boton secundario"; guardar.textContent = "Revisar cambio de roles";
          grupo.append(guardar); formulario.append(grupo);
          formulario.addEventListener("submit", evento => { evento.preventDefault(); usuariosAdmin.prepararRoles(opciones.filter(o => o.checked).map(o => o.value)); });
          const aclaracion = document.createElement("p"); aclaracion.textContent = "Puedes asignar ambos roles o retirarlos. Las inscripciones y los roles de cada curso se gestionan por separado.";
          detalle.append(aclaracion, formulario);
        }
        if (vista.cambio) {
          const aviso = document.createElement("p"); aviso.textContent = vista.cambio.tipo === "roles" ? "Asignar a " + vista.cambio.nombre + " (" + vista.detalle.correo + ") estos roles: " + (vista.cambio.roles.map(r => etiquetas[r]).join(", ") || "Sin roles academicos") + "." : (vista.cambio.activo ? "Activar" : "Desactivar") + " la cuenta de " + vista.cambio.nombre + " (" + vista.detalle.correo + ").";
          detalle.append(aviso);
          for (const [texto, accion] of [["Confirmar cambio", () => { void (vista.cambio.tipo === "roles" ? usuariosAdmin.cambiarRoles(true) : usuariosAdmin.cambiarEstado(true)); }], ["Cancelar", () => usuariosAdmin.cancelarCambio()]]) {
            const boton = document.createElement("button"); boton.type = "button"; boton.className = "boton secundario"; boton.textContent = texto;
            boton.disabled = vista.ocupada; boton.addEventListener("click", accion); detalle.append(boton);
          }
        }
      }
    } });
    document.getElementById("abrir-usuarios").addEventListener("click", () => {
      void usuariosAdmin.abrir(perfilActivo?.roles); document.getElementById("titulo-usuarios").focus();
    });
    document.getElementById("cerrar-usuarios").addEventListener("click", () => { usuariosAdmin.limpiar(); document.getElementById("abrir-usuarios").focus(); });
    document.getElementById("mas-usuarios").addEventListener("click", () => { void usuariosAdmin.cargar(); });
    document.getElementById("actualizar-usuarios").addEventListener("click", () => { void usuariosAdmin.cargar(true); });
    const notificaciones = crearControlNotificaciones({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("estado-notificaciones").textContent = vista.mensaje;
      document.getElementById("cantidad-notificaciones").textContent = `${vista.sinLeerConsultadas} sin leer entre los avisos consultados`;
      document.getElementById("mas-notificaciones").hidden = vista.siguiente === null;
      document.getElementById("mas-notificaciones").disabled = vista.ocupada;
      document.getElementById("actualizar-notificaciones").disabled = vista.ocupada;
      const lista = document.getElementById("lista-notificaciones");
      lista.setAttribute("aria-busy", String(vista.ocupada));
      lista.replaceChildren(...vista.notificaciones.map(n => {
        const fila = document.createElement("li");
        fila.className = "tarjeta-clase";
        const titulo = document.createElement("h3"); titulo.textContent = n.titulo;
        const mensaje = document.createElement("p"); mensaje.className = "descripcion-curso"; mensaje.textContent = n.mensaje;
        const fecha = document.createElement("time"); fecha.dateTime = n.creada_en; fecha.textContent = horarioPeru.format(new Date(n.creada_en));
        const lectura = document.createElement("p"); lectura.textContent = n.leida_en ? "Leida" : "Sin leer";
        fila.append(titulo, fecha, mensaje, lectura);
        if (!n.leida_en) {
          const boton = document.createElement("button"); boton.type = "button"; boton.className = "boton secundario";
          boton.textContent = "Marcar como leida"; boton.disabled = vista.ocupada;
          boton.setAttribute("aria-label", `Marcar como leida: ${n.titulo}`);
          boton.addEventListener("click", () => { void notificaciones.marcarLeida(n.id); }); fila.append(boton);
        }
        return fila;
      }));
    } });
    document.getElementById("abrir-notificaciones").addEventListener("click", () => {
      document.getElementById("notificaciones-aula").hidden = false;
      void notificaciones.abrir();
      document.getElementById("titulo-notificaciones").focus();
    });
    document.getElementById("cerrar-notificaciones").addEventListener("click", () => {
      document.getElementById("notificaciones-aula").hidden = true;
      document.getElementById("abrir-notificaciones").focus();
    });
    document.getElementById("mas-notificaciones").addEventListener("click", () => { void notificaciones.cargar(); });
    document.getElementById("actualizar-notificaciones").addEventListener("click", () => { void notificaciones.cargar(true); });
    function perderAcceso(codigo) {
      try { sesion.cerrarSesion(); } catch {}
      clases.limpiar(); sesionClase.limpiar();
      tareas.limpiar(); revision.limpiar(); evaluaciones.limpiar(); resultadosDocente.limpiar(); resultado.limpiar(); intento.limpiar();
      materiales.limpiar();
      entrega.limpiar();
      cursos.limpiar(); gestionTareas.limpiar(); cargaMateriales.limpiar(); gestionPreguntas.limpiar(); gestionEvaluaciones.limpiar(); gestionClases.limpiar(); gestionCursos.limpiar(); inscripciones.limpiar(); notificaciones.limpiar(); usuariosAdmin.limpiar(); miPerfil.limpiar(); document.getElementById("notificaciones-aula").hidden = true;
      mostrar({ estado: "error", mensaje: codigo === 401
        ? "Tu sesión venció. Ingresa nuevamente para continuar."
        : "No tienes acceso a los cursos. Consulta al responsable de tu institución." });
    }
    const clases = crearControlClases({ api, mostrar: mostrarClases, alPerderAcceso: perderAcceso });
    const gestionClases = crearGestionClases({ api, alPerderAcceso: perderAcceso,
      alCambiar: () => { if (cursoSeleccionado) void clases.abrir(cursoSeleccionado); }, mostrar: vista => {
        document.getElementById("gestion-clase").hidden = !vista.activa;
        document.getElementById("estado-gestion-clase").textContent = vista.mensaje;
        document.getElementById("guardar-clase").disabled = !vista.puedeGuardar;
        for (const [id, campo] of [["titulo-clase-nueva", "titulo"], ["descripcion-clase-nueva", "descripcion"], ["inicio-clase-nueva", "inicio"], ["fin-clase-nueva", "fin"]]) {
          const entrada = document.getElementById(id); entrada.disabled = vista.ocupada || vista.incierta;
          if (entrada.value !== vista.borrador[campo]) entrada.value = vista.borrador[campo];
        }
      }
    });
    abrirGestionClase = (clase = null) => {
      if (cursoSeleccionado && gestionClases.abrir(cursoSeleccionado.id, perfilActivo?.roles, clase)) document.getElementById("titulo-gestion-clase").focus();
    };
    document.getElementById("nueva-clase").addEventListener("click", () => { abrirGestionClase(); });
    document.getElementById("cerrar-gestion-clase").addEventListener("click", () => { gestionClases.limpiar(); });
    const editarClase = () => gestionClases.editar({ titulo: document.getElementById("titulo-clase-nueva").value,
      descripcion: document.getElementById("descripcion-clase-nueva").value, inicio: document.getElementById("inicio-clase-nueva").value, fin: document.getElementById("fin-clase-nueva").value });
    for (const id of ["titulo-clase-nueva", "descripcion-clase-nueva", "inicio-clase-nueva", "fin-clase-nueva"]) document.getElementById(id).addEventListener("input", editarClase);
    document.getElementById("formulario-clase").addEventListener("submit", evento => { evento.preventDefault(); editarClase(); void gestionClases.guardar(); });
    document.getElementById("actualizar-lista-clases").addEventListener("click", () => { if (cursoSeleccionado) void clases.abrir(cursoSeleccionado); });
    document.getElementById("volver-cursos").addEventListener("click", () => { gestionClases.limpiar(); });
    const reproductor = crearReproductorClase({ api, video: document.getElementById("video-clase"), alPerderAcceso: perderAcceso,
      mostrar: vista => {
        document.getElementById("reproduccion-clase").hidden = !vista.disponible;
        document.getElementById("estado-video").textContent = vista.mensaje;
        document.getElementById("reproducir-clase").disabled = vista.estado === "cargando";
      }
    });
    document.getElementById("reproducir-clase").addEventListener("click", () => { void reproductor.reproducir(); });
    const gestionSesion = crearGestionSesion({ api, alPerderAcceso: perderAcceso, actualizar: () => sesionClase.consultar(), mostrar: vista => {
      document.getElementById("gestion-sesion").hidden = !vista.visible;
      document.getElementById("estado-gestion-sesion").textContent = vista.mensaje;
      document.getElementById("programar-sesion").disabled = !vista.puedeProgramar;
      document.getElementById("iniciar-sesion-clase").disabled = !vista.puedeIniciar;
      document.getElementById("finalizar-sesion-clase").disabled = !vista.puedeFinalizar;
      document.getElementById("confirmar-fin-sesion").disabled = !vista.puedeFinalizar;
      document.getElementById("confirmar-fin-sesion").checked = false;
    } });
    document.getElementById("programar-sesion").addEventListener("click", () => { void gestionSesion.ejecutar("programar"); });
    document.getElementById("iniciar-sesion-clase").addEventListener("click", () => { void gestionSesion.ejecutar("iniciar"); });
    document.getElementById("finalizar-sesion-clase").addEventListener("click", () => {
      if (document.getElementById("confirmar-fin-sesion").checked) void gestionSesion.ejecutar("finalizar", true);
      else document.getElementById("estado-gestion-sesion").textContent = "Confirma primero que quieres finalizar la sesion.";
    });
    const sesionClase = crearControlSesion({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      gestionSesion.seleccionar({ cursoId: vista.cursoId, claseId: vista.claseId, usuarioId: perfilActivo?.id,
        docente: perfilActivo?.roles?.includes("docentes") === true,
        docenteId: vista.sesion?.docente_id, estado: vista.estado === "no_disponible" ? "sin_sesion" : vista.sesion?.estado });
      reproductor.seleccionar(vista.sesion?.curso_id, vista.sesion?.clase_id, vista.sesion?.estado === "en_curso");
      document.getElementById("sesion-clase").hidden = !vista.activa;
      document.getElementById("titulo-sesion").textContent = vista.titulo;
      document.getElementById("estado-sesion").textContent = vista.mensaje;
      document.getElementById("consultar-sesion").disabled = vista.estado === "cargando";
      const fechas = [];
      if (vista.sesion?.iniciada_en) fechas.push(`Inicio: ${horarioPeru.format(new Date(vista.sesion.iniciada_en))}`);
      if (vista.sesion?.finalizada_en) fechas.push(`Fin: ${horarioPeru.format(new Date(vista.sesion.finalizada_en))}`);
      document.getElementById("fechas-sesion").textContent = fechas.join(". ");
    } });
    abrirSesion = clase => {
      if (cursoSeleccionado) {
        const cursoId = cursoSeleccionado.id;
        void sesionClase.abrir(cursoId, clase);
        document.getElementById("sesion-clase").focus();
      }
    };
    document.getElementById("consultar-sesion").addEventListener("click", () => { void sesionClase.consultar(); });
    const tareas = crearControlTareas({ api, mostrar: mostrarTareas, alPerderAcceso: perderAcceso });
    const gestionTareas = crearGestionTareas({ api, alPerderAcceso: perderAcceso,
      alCambiar: () => { const cursoId = cursoSeleccionado?.id; if (cursoId) { tareas.limpiar(); void tareas.abrir(cursoId); } },
      mostrar: vista => {
        document.getElementById("gestion-tarea").hidden = !vista.activa;
        document.getElementById("estado-gestion-tarea").textContent = vista.mensaje;
        tareaEnEdicion = vista.tarea !== null;
        document.getElementById("formulario-tarea").hidden = vista.tarea?.publicada === true;
        document.getElementById("guardar-borrador-tarea").disabled = !(vista.puedeCrear || vista.puedeEditar);
        document.getElementById("guardar-borrador-tarea").textContent = vista.tarea ? "Guardar cambios del borrador" : "Guardar borrador";
        for (const [campo, valor] of [["titulo-tarea-nueva", vista.borrador.titulo], ["descripcion-tarea-nueva", vista.borrador.descripcion], ["limite-tarea-nueva", vista.borrador.fecha]]) {
          const entrada = document.getElementById(campo); entrada.disabled = vista.ocupada || vista.incierta; if (entrada.value !== valor) entrada.value = valor;
        }
        document.getElementById("resumen-borrador-tarea").textContent = vista.tarea
          ? `${vista.tarea.titulo}. Fecha limite: ${horarioPeru.format(new Date(vista.tarea.fecha_limite))}. ${vista.tarea.descripcion}` : "";
        document.getElementById("publicar-tarea").disabled = !vista.puedePublicar;
        document.getElementById("confirmar-publicacion-tarea").disabled = !vista.puedePublicar;
        document.getElementById("confirmar-publicacion-tarea").checked = false;
      }
    });
    abrirGestionTarea = (tarea = null) => {
      if (cursoSeleccionado && gestionTareas.abrir(cursoSeleccionado.id, perfilActivo?.roles, tarea)) document.getElementById("titulo-gestion-tarea").focus();
    };
    document.getElementById("nueva-tarea").addEventListener("click", () => { abrirGestionTarea(); });
    document.getElementById("cerrar-gestion-tarea").addEventListener("click", () => { gestionTareas.limpiar(); cargaMateriales.limpiar(); gestionPreguntas.limpiar(); gestionEvaluaciones.limpiar(); gestionClases.limpiar(); gestionCursos.limpiar(); inscripciones.limpiar(); });
    const editarTarea = () => gestionTareas.editar({ titulo: document.getElementById("titulo-tarea-nueva").value,
      descripcion: document.getElementById("descripcion-tarea-nueva").value, fecha: document.getElementById("limite-tarea-nueva").value });
    for (const id of ["titulo-tarea-nueva", "descripcion-tarea-nueva", "limite-tarea-nueva"]) document.getElementById(id).addEventListener("input", editarTarea);
    document.getElementById("formulario-tarea").addEventListener("submit", evento => {
      evento.preventDefault(); editarTarea();
      if (tareaEnEdicion) void gestionTareas.guardarCambios(); else void gestionTareas.crear();
    });
    document.getElementById("publicar-tarea").addEventListener("click", () => {
      if (document.getElementById("confirmar-publicacion-tarea").checked) void gestionTareas.publicar(true);
      else document.getElementById("estado-gestion-tarea").textContent = "Confirma primero que quieres publicar esta tarea para los estudiantes.";
    });
    document.getElementById("actualizar-lista-tareas").addEventListener("click", () => {
      const cursoId = cursoSeleccionado?.id; if (cursoId) { tareas.limpiar(); void tareas.abrir(cursoId); }
    });
    const revisionAdjuntos = crearControlRevisionAdjuntos({ api, alPerderAcceso: perderAcceso,
      descargar: destino => {
        const enlace = document.createElement("a"); enlace.href = destino; enlace.rel = "noopener noreferrer";
        enlace.referrerPolicy = "no-referrer"; document.body.append(enlace); enlace.click(); enlace.remove();
      }, mostrar: vista => {
        document.getElementById("estado-adjuntos-revision").textContent = vista.mensaje;
        document.getElementById("mas-adjuntos-revision").hidden = vista.siguiente === null;
        document.getElementById("mas-adjuntos-revision").disabled = vista.estado === "cargando";
        document.getElementById("reintentar-adjuntos-revision").hidden = vista.estado !== "error";
        const lista = document.getElementById("lista-adjuntos-revision");
        lista.replaceChildren(...vista.archivos.map(archivo => {
          const fila = document.createElement("li");
          const nombre = document.createElement("span"); nombre.textContent = `${archivo.nombre_original} (${archivo.tamano_bytes} bytes) `;
          const boton = document.createElement("button"); boton.type = "button"; boton.className = "boton secundario";
          boton.textContent = "Descargar archivo"; boton.disabled = vista.descargando !== null;
          boton.setAttribute("aria-label", `Descargar ${archivo.nombre_original}`);
          boton.addEventListener("click", () => { void revisionAdjuntos.descargar(archivo.id); });
          fila.append(nombre, boton); return fila;
        }));
      }
    });
    document.getElementById("mas-adjuntos-revision").addEventListener("click", () => { void revisionAdjuntos.cargar(); });
    document.getElementById("reintentar-adjuntos-revision").addEventListener("click", () => { void revisionAdjuntos.cargar(); });
    document.getElementById("cerrar-adjuntos-revision").addEventListener("click", () => {
      revisionAdjuntos.limpiar(); document.getElementById("adjuntos-revision").hidden = true;
    });
    const revision = crearControlRevision({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      if (!vista.activa) { revisionAdjuntos.limpiar(); document.getElementById("adjuntos-revision").hidden = true; }
      document.getElementById("revision-entregas").hidden = !vista.activa;
      document.getElementById("titulo-revision").textContent = vista.titulo;
      document.getElementById("estado-revision").textContent = vista.mensaje;
      document.getElementById("mas-entregas").hidden = vista.siguiente === null;
      document.getElementById("mas-entregas").disabled = vista.ocupada;
      document.getElementById("actualizar-entregas").disabled = vista.ocupada;
      const lista = document.getElementById("lista-entregas");
      lista.setAttribute("aria-busy", String(vista.ocupada));
      lista.replaceChildren(...vista.entregas.map(e => {
        const fila = document.createElement("li"); fila.className = "tarjeta-clase";
        const nombre = document.createElement("h3"); nombre.textContent = e.nombre;
        const fecha = document.createElement("time"); fecha.dateTime = e.entregada_en; fecha.textContent = horarioPeru.format(new Date(e.entregada_en));
        const contenido = document.createElement("p"); contenido.className = "descripcion-curso"; contenido.textContent = e.contenido;
        const formulario = document.createElement("form");
        const etiqueta = document.createElement("label"); etiqueta.textContent = "Porcentaje (0 a 100)";
        const porcentaje = document.createElement("input"); porcentaje.type = "number"; porcentaje.min = "0"; porcentaje.max = "100"; porcentaje.step = "0.01";
        porcentaje.required = true; porcentaje.disabled = vista.ocupada; porcentaje.value = vista.borradores[e.id]?.porcentaje ?? "";
        etiqueta.append(porcentaje);
        const comentario = document.createElement("label"); comentario.textContent = "Retroalimentacion";
        const texto = document.createElement("textarea"); texto.maxLength = 4000; texto.rows = 3; texto.disabled = vista.ocupada;
        texto.value = vista.borradores[e.id]?.retroalimentacion ?? ""; comentario.append(texto);
        const guardar = document.createElement("button"); guardar.type = "submit"; guardar.className = "boton secundario";
        guardar.textContent = "Guardar calificacion"; guardar.disabled = vista.ocupada;
        const editar = () => revision.editar(e.id, porcentaje.value, texto.value);
        porcentaje.addEventListener("input", editar); texto.addEventListener("input", editar);
        formulario.addEventListener("submit", evento => { evento.preventDefault(); editar(); void revision.calificar(e.id); });
        formulario.append(etiqueta, comentario, guardar);
        const confirmada = document.createElement("p");
        confirmada.textContent = vista.notas[e.id] ? `Calificacion confirmada: ${vista.notas[e.id].porcentaje} %. Fecha: ${horarioPeru.format(new Date(vista.notas[e.id].calificada_en))}` : "";
        const adjuntos = document.createElement("button"); adjuntos.type = "button"; adjuntos.className = "boton secundario";
        adjuntos.textContent = "Revisar archivos adjuntos";
        adjuntos.disabled = vista.ocupada;
        adjuntos.setAttribute("aria-label", `Revisar archivos adjuntos de ${e.nombre}`);
        adjuntos.addEventListener("click", () => {
          document.getElementById("adjuntos-revision").hidden = false;
          document.getElementById("titulo-adjuntos-revision").textContent = `Archivos de ${e.nombre}`;
          void revisionAdjuntos.abrir(vista.cursoId, vista.tareaId, e.id, perfilActivo?.institucion_id);
          document.getElementById("titulo-adjuntos-revision").focus();
        });
        fila.append(nombre, fecha, contenido, adjuntos, formulario, confirmada); return fila;
      }));
    } });
    abrirRevision = tarea => {
      if (cursoSeleccionado) {
        void revision.abrir(cursoSeleccionado.id, tarea, perfilActivo?.roles);
        document.getElementById("revision-entregas").focus();
      }
    };
    document.getElementById("mas-entregas").addEventListener("click", () => { void revision.cargar(); });
    document.getElementById("actualizar-entregas").addEventListener("click", () => { void revision.cargar(true); });
    document.getElementById("cerrar-revision").addEventListener("click", () => { revision.limpiar(); });
    const evaluaciones = crearControlEvaluaciones({ api, mostrar: mostrarEvaluaciones, alPerderAcceso: perderAcceso });
    const gestionPreguntas = crearGestionPreguntas({ api, alPerderAcceso: perderAcceso,
      alCambiar: () => { const cursoId = cursoSeleccionado?.id; if (cursoId) { evaluaciones.limpiar(); void evaluaciones.abrir(cursoId); } }, mostrar: vista => {
      document.getElementById("gestion-preguntas").hidden = !vista.activa;
      document.getElementById("titulo-gestion-preguntas").textContent = `Preguntas: ${vista.titulo}`;
      document.getElementById("estado-gestion-preguntas").textContent = vista.mensaje;
      document.getElementById("eliminar-pregunta-panel").hidden = vista.eliminacion === null;
      document.getElementById("pregunta-a-eliminar").textContent = vista.eliminacion ? `${vista.eliminacion.orden}. ${vista.eliminacion.enunciado}` : "";
      document.getElementById("confirmar-eliminar-pregunta").checked = false;
      document.getElementById("confirmar-eliminar-pregunta").disabled = !vista.puedeEliminar;
      document.getElementById("eliminar-pregunta-confirmada").disabled = !vista.puedeEliminar;
      document.getElementById("cancelar-eliminar-pregunta").disabled = vista.ocupada || vista.eliminacionIncierta;
      document.getElementById("publicar-evaluacion").disabled = !vista.puedePublicar;
      document.getElementById("confirmar-publicacion-evaluacion").disabled = !vista.puedePublicar;
      document.getElementById("confirmar-publicacion-evaluacion").checked = false;
      document.getElementById("aviso-publicacion-evaluacion").textContent = vista.publicada ? "Evaluacion publicada."
        : vista.publicacionIncierta ? "Publicacion pendiente de comprobar. Actualiza las evaluaciones y vuelve a abrir esta evaluacion."
        : "Consulta todas las paginas de preguntas y guarda las preguntas pendientes antes de publicar.";
      document.getElementById("campos-pregunta").disabled = !vista.editable;
      document.getElementById("modo-pregunta").textContent = vista.editando ? "Editar pregunta del borrador" : "Agregar una pregunta al borrador";
      document.getElementById("guardar-pregunta").textContent = vista.editando ? "Guardar cambios de la pregunta" : "Guardar pregunta";
      document.getElementById("cancelar-edicion-pregunta").hidden = vista.editando === null;
      document.getElementById("cancelar-edicion-pregunta").disabled = vista.ocupada || vista.incierta || vista.publicacionIncierta;
      document.getElementById("nueva-pregunta").hidden = vista.guardada === null;
      document.getElementById("nueva-pregunta").disabled = vista.ocupada;
      document.getElementById("mas-preguntas-docente").hidden = vista.siguiente === null;
      document.getElementById("mas-preguntas-docente").disabled = vista.ocupada;
      document.getElementById("actualizar-preguntas-docente").disabled = vista.ocupada;
      for (const [id, campo] of [["enunciado-pregunta", "enunciado"], ["orden-pregunta", "orden"], ["puntaje-pregunta", "puntaje"]]) {
        const entrada = document.getElementById(id); if (entrada.value !== vista.borrador[campo]) entrada.value = vista.borrador[campo];
      }
      document.getElementById("cantidad-opciones").value = String(vista.borrador.opciones.length);
      for (let i = 0; i < 6; i++) {
        document.getElementById(`fila-opcion-${i}`).hidden = i >= vista.borrador.opciones.length;
        const texto = document.getElementById(`texto-opcion-${i}`);
        if (texto.value !== (vista.borrador.opciones[i] || "")) texto.value = vista.borrador.opciones[i] || "";
        document.getElementById(`correcta-opcion-${i}`).checked = String(i) === vista.borrador.correcta;
      }
      const lista = document.getElementById("lista-preguntas-docente");
      lista.replaceChildren(...vista.preguntas.map(p => {
        const fila = document.createElement("li"); fila.className = "tarjeta-clase";
        const titulo = document.createElement("h4"); titulo.textContent = `${p.orden}. ${p.enunciado}`;
        const puntaje = document.createElement("p"); puntaje.textContent = `${p.puntaje} puntos`;
        const opciones = document.createElement("ul");
        for (const o of p.opciones) { const opcion = document.createElement("li"); opcion.textContent = `${o.texto}${o.correcta ? " (Correcta)" : ""}`; opciones.append(opcion); }
        const editar = document.createElement("button"); editar.type = "button"; editar.className = "boton secundario";
        editar.textContent = "Editar pregunta"; editar.disabled = !vista.puedeElegir;
        editar.setAttribute("aria-label", `Editar pregunta ${p.orden}`);
        editar.addEventListener("click", () => {
          if (gestionPreguntas.elegirPregunta(p.id)) document.getElementById("enunciado-pregunta").focus();
        });
        const eliminar = document.createElement("button"); eliminar.type = "button"; eliminar.className = "boton secundario";
        eliminar.textContent = "Elegir para eliminar"; eliminar.disabled = !vista.puedeElegir;
        eliminar.setAttribute("aria-label", `Elegir pregunta ${p.orden} para eliminar`);
        eliminar.addEventListener("click", () => {
          if (gestionPreguntas.elegirEliminacion(p.id)) document.getElementById("pregunta-a-eliminar").focus();
        });
        fila.append(titulo, puntaje, opciones, editar, eliminar); return fila;
      }));
    } });
    abrirPreguntas = evaluacion => {
      if (cursoSeleccionado) { void gestionPreguntas.abrir(cursoSeleccionado.id, evaluacion, perfilActivo?.roles); document.getElementById("titulo-gestion-preguntas").focus(); }
    };
    const editarPregunta = () => {
      const cantidad = Number(document.getElementById("cantidad-opciones").value);
      const correcta = document.querySelector('input[name="correcta-pregunta"]:checked');
      return gestionPreguntas.editar({ enunciado: document.getElementById("enunciado-pregunta").value, orden: document.getElementById("orden-pregunta").value,
        puntaje: document.getElementById("puntaje-pregunta").value, opciones: Array.from({ length: cantidad }, (_, i) => document.getElementById(`texto-opcion-${i}`).value), correcta: correcta?.value || "" });
    };
    document.getElementById("formulario-pregunta").addEventListener("input", editarPregunta);
    document.getElementById("cantidad-opciones").addEventListener("change", () => {
      const cantidad = Number(document.getElementById("cantidad-opciones").value);
      for (let i = 0; i < 6; i++) document.getElementById(`fila-opcion-${i}`).hidden = i >= cantidad;
      editarPregunta();
    });
    document.getElementById("formulario-pregunta").addEventListener("submit", evento => { evento.preventDefault(); editarPregunta(); void gestionPreguntas.guardar(); });
    document.getElementById("nueva-pregunta").addEventListener("click", () => { gestionPreguntas.nueva(); });
    document.getElementById("cancelar-edicion-pregunta").addEventListener("click", () => { gestionPreguntas.nueva(); });
    document.getElementById("cancelar-eliminar-pregunta").addEventListener("click", () => { gestionPreguntas.cancelarEliminacion(); });
    document.getElementById("eliminar-pregunta-confirmada").addEventListener("click", () => {
      if (document.getElementById("confirmar-eliminar-pregunta").checked) void gestionPreguntas.eliminar(true);
      else document.getElementById("estado-gestion-preguntas").textContent = "Confirma la pregunta seleccionada antes de eliminarla del borrador.";
    });
    document.getElementById("publicar-evaluacion").addEventListener("click", () => {
      if (document.getElementById("confirmar-publicacion-evaluacion").checked) void gestionPreguntas.publicarEvaluacion(true);
      else document.getElementById("estado-gestion-preguntas").textContent = "Confirma primero que quieres publicar la evaluacion para los estudiantes.";
    });
    document.getElementById("actualizar-preguntas-docente").addEventListener("click", () => { void gestionPreguntas.cargar(true); });
    document.getElementById("mas-preguntas-docente").addEventListener("click", () => { void gestionPreguntas.cargar(); });
    document.getElementById("cerrar-gestion-preguntas").addEventListener("click", () => { gestionPreguntas.limpiar(); });
    document.getElementById("volver-cursos").addEventListener("click", () => { gestionPreguntas.limpiar(); });
    const gestionEvaluaciones = crearGestionEvaluaciones({ api, alPerderAcceso: perderAcceso,
      alCambiar: () => { const cursoId = cursoSeleccionado?.id; if (cursoId) { evaluaciones.limpiar(); void evaluaciones.abrir(cursoId); } }, mostrar: vista => {
        document.getElementById("gestion-evaluacion").hidden = !vista.activa;
        document.getElementById("estado-gestion-evaluacion").textContent = vista.mensaje;
        document.getElementById("guardar-evaluacion").disabled = !vista.puedeGuardar;
        for (const [id, campo] of [["titulo-evaluacion-nueva", "titulo"], ["descripcion-evaluacion-nueva", "descripcion"], ["apertura-evaluacion-nueva", "abre_en"], ["cierre-evaluacion-nueva", "cierra_en"]]) {
          const entrada = document.getElementById(id); entrada.disabled = vista.ocupada || vista.incierta;
          if (entrada.value !== vista.borrador[campo]) entrada.value = vista.borrador[campo];
        }
      }
    });
    abrirGestionEvaluacion = (evaluacion = null) => {
      if (cursoSeleccionado && gestionEvaluaciones.abrir(cursoSeleccionado.id, perfilActivo?.roles, evaluacion)) document.getElementById("titulo-gestion-evaluacion").focus();
    };
    document.getElementById("nueva-evaluacion").addEventListener("click", () => { abrirGestionEvaluacion(); });
    document.getElementById("cerrar-gestion-evaluacion").addEventListener("click", () => { gestionEvaluaciones.limpiar(); });
    const editarEvaluacion = () => gestionEvaluaciones.editar({ titulo: document.getElementById("titulo-evaluacion-nueva").value,
      descripcion: document.getElementById("descripcion-evaluacion-nueva").value, abre_en: document.getElementById("apertura-evaluacion-nueva").value, cierra_en: document.getElementById("cierre-evaluacion-nueva").value });
    for (const id of ["titulo-evaluacion-nueva", "descripcion-evaluacion-nueva", "apertura-evaluacion-nueva", "cierre-evaluacion-nueva"]) document.getElementById(id).addEventListener("input", editarEvaluacion);
    document.getElementById("formulario-evaluacion").addEventListener("submit", evento => { evento.preventDefault(); editarEvaluacion(); void gestionEvaluaciones.guardar(); });
    document.getElementById("actualizar-lista-evaluaciones").addEventListener("click", () => {
      const cursoId = cursoSeleccionado?.id; if (cursoId) { evaluaciones.limpiar(); void evaluaciones.abrir(cursoId); }
    });
    document.getElementById("volver-cursos").addEventListener("click", () => { gestionEvaluaciones.limpiar(); });
    const resultadosDocente = crearControlResultadosDocente({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("resultados-docente").hidden = !vista.activa;
      document.getElementById("titulo-resultados-docente").textContent = vista.titulo;
      document.getElementById("estado-resultados-docente").textContent = vista.mensaje;
      document.getElementById("mas-resultados-docente").hidden = vista.siguiente === null;
      document.getElementById("mas-resultados-docente").disabled = vista.ocupada;
      document.getElementById("actualizar-resultados-docente").disabled = vista.ocupada;
      const lista = document.getElementById("lista-resultados-docente"); lista.setAttribute("aria-busy", String(vista.ocupada));
      lista.replaceChildren(...vista.resultados.map(r => {
        const fila = document.createElement("li"); fila.className = "tarjeta-clase";
        const nombre = document.createElement("h3"); nombre.textContent = r.nombre;
        const nota = document.createElement("p"); nota.className = "porcentaje-calificacion";
        nota.textContent = `${new Intl.NumberFormat("es-PE", { maximumFractionDigits: 2 }).format(r.porcentaje)} %`;
        const fechas = document.createElement("p"); fechas.className = "horario-clase";
        fechas.textContent = `Inicio: ${horarioPeru.format(new Date(r.iniciado_en))}. Finalizacion: ${horarioPeru.format(new Date(r.finalizado_en))}.`;
        fila.append(nombre, nota, fechas); return fila;
      }));
    } });
    abrirResultadosDocente = evaluacion => {
      if (cursoSeleccionado) {
        void resultadosDocente.abrir(cursoSeleccionado.id, evaluacion, perfilActivo?.roles);
        document.getElementById("titulo-resultados-docente").focus();
      }
    };
    document.getElementById("mas-resultados-docente").addEventListener("click", () => { void resultadosDocente.cargar(); });
    document.getElementById("actualizar-resultados-docente").addEventListener("click", () => { void resultadosDocente.cargar(true); });
    document.getElementById("cerrar-resultados-docente").addEventListener("click", () => { resultadosDocente.limpiar(); });
    const intento = crearControlIntento({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("intento-evaluacion").hidden = !vista.activa;
      document.getElementById("titulo-intento").textContent = vista.titulo;
      document.getElementById("estado-intento").textContent = vista.mensaje;
      document.getElementById("fecha-intento").textContent = vista.intento
        ? `Inicio registrado: ${horarioPeru.format(new Date(vista.intento.iniciado_en))}` : "";
      document.getElementById("retomar-intento").disabled = !vista.puedeRetomar;
      const mas = document.getElementById("mas-preguntas");
      mas.hidden = vista.siguiente === null;
      mas.disabled = vista.estado === "cargando";
      document.getElementById("reintentar-preguntas").hidden = vista.estado !== "error" || !vista.intento;
      document.getElementById("finalizar-intento").disabled = !vista.puedeFinalizar;
      document.getElementById("confirmar-finalizacion").disabled = !vista.puedeFinalizar;
      document.getElementById("confirmar-finalizacion").checked = false;
      document.getElementById("aviso-finalizacion").textContent = vista.intento?.finalizado_en
        ? "Intento finalizado." : `${vista.sinResponder} preguntas consultadas sin responder. Guarda tus selecciones y consulta todas las preguntas antes de finalizar.`;
      const lista = document.getElementById("preguntas-intento");
      lista.replaceChildren(...vista.preguntas.map(pregunta => {
        const fila = document.createElement("li");
        fila.className = "tarjeta-clase";
        const titulo = document.createElement("h3");
        titulo.textContent = `${pregunta.orden}. ${pregunta.enunciado}`;
        const puntaje = document.createElement("p");
        puntaje.textContent = `${new Intl.NumberFormat("es-PE").format(pregunta.puntaje)} puntos`;
        const opciones = document.createElement("ul");
        for (const opcion of pregunta.opciones) {
          const texto = document.createElement("li");
          const etiqueta = document.createElement("label");
          const radio = document.createElement("input");
          radio.type = "radio";
          radio.name = `pregunta-${pregunta.id}`;
          radio.value = opcion.id;
          radio.checked = opcion.id === (vista.borradores[pregunta.id] || pregunta.opcion_seleccionada_id);
          radio.disabled = !vista.editable;
          radio.addEventListener("change", () => {
            intento.editar(pregunta.id, opcion.id);
            document.getElementById(`opcion-${opcion.id}`)?.focus();
          });
          radio.id = `opcion-${opcion.id}`;
          etiqueta.append(radio, ` ${opcion.texto}${opcion.id === pregunta.opcion_seleccionada_id ? " (Respuesta guardada)" : ""}`);
          texto.append(etiqueta);
          opciones.append(texto);
        }
        const guardar = document.createElement("button");
        guardar.type = "button";
        guardar.className = "boton secundario";
        guardar.textContent = "Guardar respuesta";
        guardar.setAttribute("aria-label", `Guardar respuesta de la pregunta ${pregunta.orden}`);
        guardar.disabled = !vista.editable || !vista.borradores[pregunta.id];
        guardar.addEventListener("click", () => { void intento.guardar(pregunta.id); });
        fila.append(titulo, puntaje, opciones, guardar);
        return fila;
      }));
    } });
    abrirIntento = evaluacion => {
      if (cursoSeleccionado && perfilActivo?.roles?.includes("estudiantes")) {
        void intento.abrir(cursoSeleccionado.id, evaluacion);
        document.getElementById("intento-evaluacion").focus();
      }
    };
    document.getElementById("retomar-intento").addEventListener("click", () => { void intento.retomar(); });
    document.getElementById("finalizar-intento").addEventListener("click", () => {
      const confirmada = document.getElementById("confirmar-finalizacion").checked;
      if (confirmada) void intento.finalizar(true);
      else document.getElementById("estado-intento").textContent = "Marca la confirmacion antes de finalizar el intento.";
    });
    document.getElementById("mas-preguntas").addEventListener("click", () => { void intento.cargar(); });
    document.getElementById("reintentar-preguntas").addEventListener("click", () => { void intento.cargar(); });
    const resultado = crearControlResultado({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("resultado-evaluacion").hidden = !vista.activa;
      document.getElementById("titulo-resultado").textContent = vista.titulo;
      document.getElementById("estado-resultado").textContent = vista.mensaje;
      document.getElementById("nota-resultado").textContent = vista.resultado
        ? `${new Intl.NumberFormat("es-PE", { maximumFractionDigits: 2 }).format(vista.resultado.porcentaje)} %` : "";
      document.getElementById("fechas-resultado").textContent = vista.resultado
        ? `Iniciado: ${horarioPeru.format(new Date(vista.resultado.iniciado_en))}. Finalizado: ${horarioPeru.format(new Date(vista.resultado.finalizado_en))}.` : "";
      document.getElementById("consultar-resultado").disabled = vista.estado === "cargando";
    } });
    abrirResultado = evaluacion => {
      if (cursoSeleccionado && perfilActivo?.roles?.includes("estudiantes")) {
        void resultado.abrir(cursoSeleccionado.id, evaluacion);
        document.getElementById("resultado-evaluacion").focus();
      }
    };
    document.getElementById("consultar-resultado").addEventListener("click", () => { void resultado.consultar(); });
    const materiales = crearControlMateriales({
      api, mostrar: mostrarMateriales, alPerderAcceso: perderAcceso,
      descargar: destino => {
        const enlace = document.createElement("a");
        enlace.href = destino;
        enlace.rel = "noopener noreferrer";
        enlace.referrerPolicy = "no-referrer";
        document.body.append(enlace);
        enlace.click();
        enlace.remove();
      }
    });
    descargarMaterial = archivoId => { void materiales.descargar(archivoId); };
    const cargaMateriales = crearCargaMateriales({ api, alPerderAcceso: perderAcceso,
      alActualizar: () => { const cursoId = cursoSeleccionado?.id; if (cursoId) { materiales.limpiar(); void materiales.abrir(cursoId, perfilActivo?.institucion_id); } },
      mostrar: vista => {
        document.getElementById("carga-materiales").hidden = !vista.activa;
        document.getElementById("estado-carga-material").textContent = vista.mensaje;
        document.getElementById("archivo-material").disabled = vista.ocupada || vista.registroIncierto;
        document.getElementById("subir-material").disabled = vista.ocupada || vista.registroIncierto;
        document.getElementById("comprobar-material-pendiente").hidden = vista.pendiente === null;
        document.getElementById("comprobar-material-pendiente").disabled = vista.ocupada;
        document.getElementById("material-pendiente").textContent = vista.pendiente ? `Carga pendiente: ${vista.pendiente.nombre_original} (${vista.pendiente.tamano_bytes} bytes)` : "";
        if (!vista.activa) document.getElementById("archivo-material").value = "";
      }
    });
    comprobarMaterial = archivo => { void cargaMateriales.comprobar(archivo); };
    document.getElementById("subir-material").addEventListener("click", () => {
      const archivo = document.getElementById("archivo-material").files[0];
      if (archivo) void cargaMateriales.subir(archivo).then(confirmado => { if (confirmado) document.getElementById("archivo-material").value = ""; });
      else document.getElementById("estado-carga-material").textContent = "Selecciona primero un archivo para agregar al curso.";
    });
    document.getElementById("comprobar-material-pendiente").addEventListener("click", () => { void cargaMateriales.comprobar(); });
    document.getElementById("actualizar-lista-materiales").addEventListener("click", () => {
      const cursoId = cursoSeleccionado?.id; if (cursoId) { materiales.limpiar(); void materiales.abrir(cursoId, perfilActivo?.institucion_id); }
    });
    document.getElementById("volver-cursos").addEventListener("click", () => { cargaMateriales.limpiar(); });
    const calificacion = crearControlCalificacion({ api, mostrar: mostrarCalificacion, alPerderAcceso: perderAcceso });
    const adjuntos = crearControlAdjuntos({ api, alPerderAcceso: perderAcceso,
      descargar: destino => {
        const enlace = document.createElement("a");
        enlace.href = destino;
        enlace.rel = "noopener noreferrer";
        enlace.referrerPolicy = "no-referrer";
        document.body.append(enlace);
        enlace.click();
        enlace.remove();
      }, mostrar: vista => {
      document.getElementById("adjuntos-entrega").hidden = !vista.activa;
      document.getElementById("estado-adjuntos").textContent = vista.mensaje;
      document.getElementById("archivo-entrega").disabled = vista.ocupada || !vista.editable;
      document.getElementById("subir-adjunto").disabled = vista.ocupada || !vista.editable;
      document.getElementById("comprobar-adjunto").hidden = !vista.pendiente;
      document.getElementById("comprobar-adjunto").disabled = vista.ocupada;
      document.getElementById("consultar-adjuntos").disabled = vista.ocupada;
      document.getElementById("mas-adjuntos").hidden = vista.siguiente === null;
      document.getElementById("mas-adjuntos").disabled = vista.ocupada;
      if (!vista.activa) document.getElementById("archivo-entrega").value = "";
      const lista = document.getElementById("lista-adjuntos");
      lista.replaceChildren();
      for (const archivo of vista.archivos) {
        const fila = document.createElement("li");
        fila.textContent = `${archivo.nombre_original} — ${archivo.tamano_bytes} bytes — ${archivo.estado}`;
        if (archivo.estado === "disponible") {
          const boton = document.createElement("button");
          boton.type = "button";
          boton.textContent = "Descargar archivo";
          boton.disabled = vista.ocupada;
          boton.addEventListener("click", () => { void adjuntos.descargar(archivo.id); });
          fila.append(boton);
        }
        if (archivo.estado === "pendiente") {
          const boton = document.createElement("button");
          boton.type = "button";
          boton.textContent = "Comprobar archivo";
          boton.disabled = vista.ocupada;
          boton.addEventListener("click", () => { void adjuntos.comprobar(archivo.id); });
          fila.append(boton);
        }
        lista.append(fila);
      }
    } });
    const entrega = crearControlEntrega({
      api, alPerderAcceso: perderAcceso,
      mostrar: vista => {
        mostrarEntrega(vista);
        if (vista.tarea && vista.entrega && cursoSeleccionado) {
          void calificacion.abrir(cursoSeleccionado.id, vista.tarea.id, vista.entrega.id);
          void adjuntos.abrir({ cursoId: cursoSeleccionado.id, tareaId: vista.tarea.id, entregaId: vista.entrega.id,
            institucionId: perfilActivo?.institucion_id, limite: vista.tarea.fecha_limite });
        } else {
          calificacion.limpiar();
          adjuntos.limpiar();
        }
      }
    });
    const cursos = crearControlCursos({ api, mostrar: mostrarCursos, alPerderAcceso: perderAcceso });
    const inscripciones = crearGestionInscripciones({ api, alPerderAcceso: perderAcceso, mostrar: vista => {
      document.getElementById("inscripciones-curso").hidden = !vista.activa;
      document.getElementById("titulo-inscripciones").textContent = vista.curso ? `Gestionar participantes en ${vista.curso.nombre}` : "";
      document.getElementById("estado-inscripciones").textContent = vista.mensaje;
      document.getElementById("mas-usuarios-inscripcion").hidden = vista.siguiente === null;
      document.getElementById("mas-usuarios-inscripcion").disabled = vista.ocupada;
      document.getElementById("reintentar-inscripciones").hidden = vista.estado !== "error";
      document.getElementById("confirmar-inscripcion").disabled = !vista.seleccion || vista.ocupada;
      document.getElementById("confirmar-inscripcion").textContent = vista.seleccion?.rol === "retirar" ? "Confirmar retiro del curso" : "Confirmar inscripcion";
      document.getElementById("aceptar-inscripcion").checked = false;
      document.getElementById("aceptar-inscripcion").disabled = !vista.seleccion || vista.ocupada;
      document.getElementById("resumen-inscripcion").textContent = vista.seleccion
        ? `${vista.seleccion.nombre} (${vista.seleccion.correo}), ${vista.seleccion.rol === "retirar" ? "retirar inscripcion" : `rol ${vista.seleccion.rol === "docentes" ? "docente" : "estudiante"}`}, curso ${vista.curso.nombre}.` : "";
      const lista = document.getElementById("usuarios-inscripcion"); lista.setAttribute("aria-busy", String(vista.ocupada));
      lista.replaceChildren(...vista.usuarios.map(u => {
        const fila = document.createElement("li"); fila.className = "tarjeta-clase";
        const nombre = document.createElement("h3"); nombre.textContent = u.nombre;
        const correo = document.createElement("p"); correo.textContent = `${u.correo}${u.activo ? "" : " (Usuario inactivo)"}`;
        fila.append(nombre, correo);
        for (const [rol, etiqueta] of [["estudiantes", "Elegir como estudiante"], ["docentes", "Elegir como docente"], ["retirar", "Elegir para retirar del curso"]]) {
          const boton = document.createElement("button"); boton.type = "button"; boton.className = "boton secundario";
          boton.textContent = etiqueta; boton.disabled = (!u.activo && rol !== "retirar") || vista.ocupada;
          boton.addEventListener("click", () => { inscripciones.elegir(u.id, rol); }); fila.append(boton);
        }
        return fila;
      }));
    } });
    document.getElementById("gestionar-inscripciones").addEventListener("click", () => {
      if (cursoSeleccionado) { void inscripciones.abrir(cursoSeleccionado, perfilActivo?.roles); document.getElementById("titulo-inscripciones").focus(); }
    });
    document.getElementById("mas-usuarios-inscripcion").addEventListener("click", () => { void inscripciones.cargar(); });
    document.getElementById("reintentar-inscripciones").addEventListener("click", () => { void inscripciones.cargar(); });
    document.getElementById("volver-cursos").addEventListener("click", () => { inscripciones.limpiar(); });
    document.getElementById("cerrar-inscripciones").addEventListener("click", () => { inscripciones.limpiar(); document.getElementById("gestionar-inscripciones").focus(); });
    document.getElementById("confirmar-inscripcion").addEventListener("click", () => {
      if (document.getElementById("aceptar-inscripcion").checked) void inscripciones.inscribir(true);
      else document.getElementById("estado-inscripciones").textContent = "Confirma el usuario, el curso y la accion elegida antes de continuar.";
    });
    const gestionCursos = crearGestionCursos({ api, alPerderAcceso: perderAcceso,
      alCambiar: () => { cursos.limpiar(); void cursos.cargar(); }, mostrar: vista => {
        document.getElementById("gestion-curso").hidden = !vista.activa;
        document.getElementById("estado-gestion-curso").textContent = vista.mensaje;
        document.getElementById("guardar-curso").disabled = !vista.puedeCrear;
        for (const [id, campo] of [["codigo-curso-nuevo", "codigo"], ["nombre-curso-nuevo", "nombre"], ["descripcion-curso-nuevo", "descripcion"]]) {
          const entrada = document.getElementById(id); entrada.disabled = vista.ocupada || vista.incierta || vista.curso !== null;
          if (entrada.value !== vista.borrador[campo]) entrada.value = vista.borrador[campo];
        }
      }
    });
    document.getElementById("nuevo-curso").addEventListener("click", () => {
      if (gestionCursos.abrir(perfilActivo?.roles)) document.getElementById("titulo-gestion-curso").focus();
    });
    document.getElementById("cerrar-gestion-curso").addEventListener("click", () => { gestionCursos.limpiar(); inscripciones.limpiar(); document.getElementById("nuevo-curso").focus(); });
    const editarCurso = () => gestionCursos.editar({ codigo: document.getElementById("codigo-curso-nuevo").value,
      nombre: document.getElementById("nombre-curso-nuevo").value, descripcion: document.getElementById("descripcion-curso-nuevo").value });
    for (const id of ["codigo-curso-nuevo", "nombre-curso-nuevo", "descripcion-curso-nuevo"]) document.getElementById(id).addEventListener("input", editarCurso);
    document.getElementById("formulario-curso").addEventListener("submit", evento => { evento.preventDefault(); editarCurso(); void gestionCursos.crear(); });
    document.getElementById("actualizar-cursos").addEventListener("click", () => { cursos.limpiar(); void cursos.cargar(); });
    abrirCurso = curso => {
      gestionTareas.limpiar(); cargaMateriales.limpiar(); gestionPreguntas.limpiar(); gestionEvaluaciones.limpiar(); gestionClases.limpiar(); gestionCursos.limpiar(); inscripciones.limpiar();
      sesionClase.limpiar();
      materiales.limpiar();
      entrega.limpiar();
      tareas.limpiar(); revision.limpiar(); evaluaciones.limpiar(); resultadosDocente.limpiar(); resultado.limpiar(); intento.limpiar();
      pestanaCurso = "clases";
      void clases.abrir(curso);
    };
    abrirEntrega = tarea => {
      if (cursoSeleccionado && Array.isArray(perfilActivo?.roles) && perfilActivo.roles.includes("estudiantes")) {
        void entrega.abrir(cursoSeleccionado.id, tarea, perfilActivo.id);
      }
    };
    const control = crearControlAcceso({
      sesion, api,
      mostrar: vista => {
        if (vista.estado !== "autenticada") {
          clases.limpiar(); sesionClase.limpiar();
          tareas.limpiar(); revision.limpiar(); evaluaciones.limpiar(); resultadosDocente.limpiar(); resultado.limpiar(); intento.limpiar();
          materiales.limpiar();
          entrega.limpiar();
          cursos.limpiar(); gestionTareas.limpiar(); cargaMateriales.limpiar(); gestionPreguntas.limpiar(); gestionEvaluaciones.limpiar(); gestionClases.limpiar(); gestionCursos.limpiar(); inscripciones.limpiar(); notificaciones.limpiar(); usuariosAdmin.limpiar(); miPerfil.limpiar(); document.getElementById("notificaciones-aula").hidden = true;
        }
        mostrar(vista);
        if (vista.estado === "autenticada") void cursos.cargar();
      },
      navegar: destino => window.location.assign(destino),
      limpiarRetorno: () => window.history.replaceState(null, "", "/")
    });
    ingresar.addEventListener("click", () => { void control.iniciar(); });
    salir.addEventListener("click", () => { control.salir(); });
    document.getElementById("salir-aula").addEventListener("click", () => { control.salir(); });
    document.getElementById("mas-cursos").addEventListener("click", () => { void cursos.cargar(); });
    document.getElementById("reintentar-cursos").addEventListener("click", () => { void cursos.cargar(); });
    document.getElementById("volver-cursos").addEventListener("click", () => { entrega.limpiar(); materiales.limpiar(); clases.limpiar(); sesionClase.limpiar(); tareas.limpiar(); revision.limpiar(); evaluaciones.limpiar(); resultadosDocente.limpiar(); resultado.limpiar(); intento.limpiar(); });
    document.getElementById("mas-clases").addEventListener("click", () => { void clases.cargar(); });
    document.getElementById("reintentar-clases").addEventListener("click", () => { void clases.cargar(); });
    function seleccionarPestana(nombre) {
      if (!cursoSeleccionado) return;
      pestanaCurso = nombre;
      actualizarPestanas();
      if (nombre === "tareas") void tareas.abrir(cursoSeleccionado.id);
      if (nombre === "evaluaciones") void evaluaciones.abrir(cursoSeleccionado.id);
      if (nombre === "materiales") {
        cargaMateriales.abrir(cursoSeleccionado.id, perfilActivo.institucion_id, perfilActivo.roles);
        void materiales.abrir(cursoSeleccionado.id, perfilActivo.institucion_id);
      }
    }
    for (const nombre of seccionesCurso) {
      const boton = document.getElementById(`tab-${nombre}`);
      boton.addEventListener("click", () => { seleccionarPestana(nombre); });
      boton.addEventListener("keydown", evento => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(evento.key)) return;
        evento.preventDefault();
        const indice = seccionesCurso.indexOf(nombre);
        const siguiente = evento.key === "Home" ? seccionesCurso[0] : evento.key === "End" ? seccionesCurso.at(-1)
          : seccionesCurso[(indice + (evento.key === "ArrowRight" ? 1 : -1) + seccionesCurso.length) % seccionesCurso.length];
        seleccionarPestana(siguiente);
        document.getElementById(`tab-${siguiente}`).focus();
      });
    }
    document.getElementById("mas-tareas").addEventListener("click", () => { void tareas.cargar(); });
    document.getElementById("mas-evaluaciones").addEventListener("click", () => { void evaluaciones.cargar(); });
    document.getElementById("reintentar-evaluaciones").addEventListener("click", () => { void evaluaciones.cargar(); });
    document.getElementById("reintentar-tareas").addEventListener("click", () => { void tareas.cargar(); });
    document.getElementById("mas-materiales").addEventListener("click", () => { void materiales.cargar(); });
    document.getElementById("reintentar-materiales").addEventListener("click", () => { void materiales.cargar(); });
    document.getElementById("volver-tareas").addEventListener("click", () => { entrega.limpiar(); });
    document.getElementById("respuesta-entrega").addEventListener("input", evento => { entrega.editar(evento.target.value); });
    document.getElementById("formulario-entrega").addEventListener("submit", evento => {
      evento.preventDefault();
      entrega.editar(document.getElementById("respuesta-entrega").value);
      void entrega.guardar();
    });
    document.getElementById("consultar-entrega").addEventListener("click", () => { void entrega.consultar(); });
    document.getElementById("consultar-calificacion").addEventListener("click", () => { void calificacion.consultar(); });
    document.getElementById("subir-adjunto").addEventListener("click", () => {
      const archivo = document.getElementById("archivo-entrega").files[0];
      if (archivo) void adjuntos.subir(archivo);
      else document.getElementById("estado-adjuntos").textContent = "Selecciona primero el archivo que quieres adjuntar.";
    });
    document.getElementById("comprobar-adjunto").addEventListener("click", () => { void adjuntos.comprobar(); });
    document.getElementById("consultar-adjuntos").addEventListener("click", () => { void adjuntos.consultar(); });
    document.getElementById("mas-adjuntos").addEventListener("click", () => { void adjuntos.consultar(true); });
    mostrar({ estado: "lista", mensaje: "Usa tu cuenta institucional para continuar." });
    if (esRetorno) await control.completar(direccionInicial);
  } catch {
    estado.textContent = "El acceso al aula no está disponible en este momento.";
    ingresar.disabled = true;
  }
}

void prepararAcceso();
