import { crearSesionCognito } from "./sesion_cognito.js";
import { crearClienteApi } from "./cliente_api.js";
import { crearControlAcceso } from "./control_acceso.js";
import { crearControlCursos } from "./control_cursos.js";

const ingresar = document.getElementById("ingresar");
const salir = document.getElementById("salir");
const estado = document.getElementById("estado");
const direccionInicial = window.location.href;
const esRetorno = window.location.pathname === "/acceso/retorno";
if (esRetorno) window.history.replaceState(null, "", "/");

function mostrar(vista) {
  const autenticada = vista.estado === "autenticada";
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
  document.getElementById("titulo-acceso").textContent = vista.estado === "autenticada" ? "Ya est�s dentro." : "Contin�a donde lo dejaste.";
  document.getElementById("descripcion-acceso").textContent = vista.estado === "autenticada"
    ? "Tu cuenta institucional est� lista para acceder al aula."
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
      ["p", "descripcion-curso", curso.descripcion || "Sin descripci�n."]
    ]) {
      const campo = document.createElement(etiqueta);
      campo.className = clase;
      campo.textContent = texto;
      tarjeta.append(campo);
    }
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
    const cursos = crearControlCursos({
      api, mostrar: mostrarCursos,
      alPerderAcceso: codigo => {
        try { sesion.cerrarSesion(); } catch {}
        cursos.limpiar();
        mostrar({ estado: "error", mensaje: codigo === 401
          ? "Tu sesi�n venci�. Ingresa nuevamente para continuar."
          : "No tienes acceso a los cursos. Consulta al responsable de tu instituci�n." });
      }
    });
    const control = crearControlAcceso({
      sesion, api,
      mostrar: vista => {
        if (vista.estado !== "autenticada") cursos.limpiar();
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
    mostrar({ estado: "lista", mensaje: "Usa tu cuenta institucional para continuar." });
    if (esRetorno) await control.completar(direccionInicial);
  } catch {
    estado.textContent = "El acceso al aula no est� disponible en este momento.";
    ingresar.disabled = true;
  }
}

void prepararAcceso();
