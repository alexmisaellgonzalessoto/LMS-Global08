function errorInstitucion(mensaje, estado) {
  return Object.assign(new Error(mensaje), { estado });
}

function crearResolverInstitucion({ consultar = fetch } = {}) {
  return async function resolverInstitucion(tokenAcceso, usuarioId) {
    if (typeof tokenAcceso !== "string" || !tokenAcceso || typeof usuarioId !== "string" || !usuarioId) {
      throw errorInstitucion("Se requiere una identidad autenticada.", 401);
    }
    let respuesta;
    let datos;
    try {
      respuesta = await consultar("https://cognito-idp.us-east-2.amazonaws.com/", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-amz-json-1.1",
          "X-Amz-Target": "AWSCognitoIdentityProviderService.GetUser"
        },
        body: JSON.stringify({ AccessToken: tokenAcceso }),
        signal: AbortSignal.timeout(5000),
        redirect: "error"
      });
      datos = await respuesta.json();
    } catch {
      throw errorInstitucion("No se pudo comprobar la institucion del usuario.", 503);
    }
    if (!respuesta.ok) {
      const noAutorizado = typeof datos?.__type === "string" && datos.__type.split("#").pop() === "NotAuthorizedException";
      throw errorInstitucion(noAutorizado ? "La sesion no es valida." : "No se pudo comprobar la institucion del usuario.", noAutorizado ? 401 : 503);
    }
    const atributos = Array.isArray(datos?.UserAttributes) ? datos.UserAttributes : [];
    const identidades = atributos.filter(atributo => atributo?.Name === "sub");
    const instituciones = atributos.filter(atributo => atributo?.Name === "custom:institucion_id");
    if (identidades.length !== 1 || identidades[0].Value !== usuarioId || instituciones.length !== 1 ||
        typeof instituciones[0].Value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(instituciones[0].Value)) {
      throw errorInstitucion("El usuario no tiene una institucion valida asignada.", 403);
    }
    return instituciones[0].Value;
  };
}

module.exports = { crearResolverInstitucion };
