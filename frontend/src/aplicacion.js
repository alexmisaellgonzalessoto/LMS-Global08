import { crearSesionCognito } from "./sesion_cognito.js";
import { crearClienteApi } from "./cliente_api.js";
import { crearControlAcceso } from "./control_acceso.js";

const ingresar = document.getElementById("ingresar");
const salir = document.getElementById("salir");
const estado = document.getElementById("estado");
const direccionInicial = window.location.href;
const esRetorno = window.location.pathname === "/acceso/retorno";
if (esRetorno) window.history.replaceState(null, "", "/");

function mostrar(vista) {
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
    const control = crearControlAcceso({
      sesion, api, mostrar,
      navegar: destino => window.location.assign(destino),
      limpiarRetorno: () => window.history.replaceState(null, "", "/")
    });
    ingresar.addEventListener("click", () => { void control.iniciar(); });
    salir.addEventListener("click", () => { control.salir(); });
    mostrar({ estado: "lista", mensaje: "Usa tu cuenta institucional para continuar." });
    if (esRetorno) await control.completar(direccionInicial);
  } catch {
    estado.textContent = "El acceso al aula no est� disponible en este momento.";
    ingresar.disabled = true;
  }
}

void prepararAcceso();
