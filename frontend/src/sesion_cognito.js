export class ErrorSesion extends Error {
  constructor() {
    super("No se pudo completar el acceso. Inicia sesion nuevamente.");
    this.name = "ErrorSesion";
  }
}

function codificar(datos) {
  return btoa(String.fromCharCode(...new Uint8Array(datos))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function crearSesionCognito({
  accesoBase, clienteId, origen,
  almacen = globalThis.sessionStorage,
  solicitar = globalThis.fetch,
  criptografia = globalThis.crypto,
  reloj = Date.now,
  permitirLocal = false
} = {}) {
  let acceso;
  let web;
  try {
    acceso = new URL(accesoBase);
    web = new URL(origen);
  } catch {
    throw new ErrorSesion();
  }
  const local = permitirLocal === true && web.protocol === "http:" && ["localhost", "127.0.0.1"].includes(web.hostname);
  if (acceso.protocol !== "https:" || acceso.port || acceso.username || acceso.password || acceso.pathname !== "/" || acceso.search || acceso.hash ||
      !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.auth\.us-east-2\.amazoncognito\.com$/.test(acceso.hostname) ||
      (web.protocol !== "https:" && !local) || web.origin !== origen ||
      typeof clienteId !== "string" || !/^[a-z0-9]{1,128}$/.test(clienteId) ||
      typeof solicitar !== "function" || typeof reloj !== "function" ||
      typeof criptografia?.getRandomValues !== "function" || typeof criptografia?.subtle?.digest !== "function" ||
      !["getItem", "setItem", "removeItem"].every(metodo => typeof almacen?.[metodo] === "function")) {
    throw new ErrorSesion();
  }
  const retorno = `${web.origin}/acceso/retorno`;
  const clave = `lms-global08:acceso:${acceso.hostname}:${clienteId}:${web.origin}`;
  let token = null;
  let venceEn = 0;
  let generacion = 0;

  return {
    async iniciarAcceso() {
      const intento = ++generacion;
      token = null;
      venceEn = 0;
      try {
        almacen.removeItem(clave);
        const verificador = codificar(criptografia.getRandomValues(new Uint8Array(32)));
        const estado = codificar(criptografia.getRandomValues(new Uint8Array(32)));
        const desafio = codificar(await criptografia.subtle.digest("SHA-256", new TextEncoder().encode(verificador)));
        if (intento !== generacion) throw new ErrorSesion();
        almacen.setItem(clave, JSON.stringify({ verificador, estado, creadoEn: reloj() }));
        const destino = new URL("/oauth2/authorize", acceso);
        destino.search = new URLSearchParams({
          response_type: "code", client_id: clienteId, redirect_uri: retorno,
          scope: "openid email aws.cognito.signin.user.admin", state: estado,
          code_challenge: desafio, code_challenge_method: "S256"
        }).toString();
        return destino.href;
      } catch {
        throw new ErrorSesion();
      }
    },

    async completarAcceso(direccion) {
      const intento = ++generacion;
      token = null;
      venceEn = 0;
      try {
        const guardado = almacen.getItem(clave);
        almacen.removeItem(clave);
        const pendiente = JSON.parse(guardado || "null");
        const llegada = new URL(direccion);
        const ahora = reloj();
        if (llegada.origin !== web.origin || llegada.pathname !== "/acceso/retorno" || llegada.hash ||
            !pendiente || !/^[A-Za-z0-9_-]{43}$/.test(pendiente.verificador || "") ||
            !/^[A-Za-z0-9_-]{43}$/.test(pendiente.estado || "") ||
            !Number.isSafeInteger(pendiente.creadoEn) || !Number.isSafeInteger(ahora) ||
            ahora < pendiente.creadoEn || ahora - pendiente.creadoEn > 600000 ||
            llegada.searchParams.getAll("state").length !== 1 || llegada.searchParams.get("state") !== pendiente.estado ||
            llegada.searchParams.has("error") || llegada.searchParams.getAll("code").length !== 1) throw new ErrorSesion();
        const codigo = llegada.searchParams.get("code");
        if (!codigo || codigo.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(codigo)) throw new ErrorSesion();
        const respuesta = await solicitar(new URL("/oauth2/token", acceso).href, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body: new URLSearchParams({
            grant_type: "authorization_code", client_id: clienteId,
            redirect_uri: retorno, code: codigo, code_verifier: pendiente.verificador
          }).toString(),
          cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(10000)
        });
        if (!respuesta.ok || !/^application\/json(?:\s*;|$)/i.test(respuesta.headers.get("content-type") || "")) throw new ErrorSesion();
        const datos = await respuesta.json();
        if (intento !== generacion || datos?.token_type !== "Bearer" ||
            typeof datos.access_token !== "string" || !datos.access_token || datos.access_token.length > 16384 || /\s/.test(datos.access_token) ||
            !Number.isInteger(datos.expires_in) || datos.expires_in < 1 || datos.expires_in > 3600) throw new ErrorSesion();
        token = datos.access_token;
        venceEn = ahora + datos.expires_in * 1000;
        return { autenticada: true, venceEn };
      } catch {
        throw new ErrorSesion();
      }
    },

    obtenerToken() {
      if (!token || reloj() + 30000 >= venceEn) {
        token = null;
        venceEn = 0;
      }
      return token;
    },

    cerrarSesion() {
      generacion++;
      token = null;
      venceEn = 0;
      try {
        almacen.removeItem(clave);
      } catch {
        throw new ErrorSesion();
      }
      const destino = new URL("/logout", acceso);
      destino.search = new URLSearchParams({ client_id: clienteId, logout_uri: `${web.origin}/` }).toString();
      return destino.href;
    }
  };
}
