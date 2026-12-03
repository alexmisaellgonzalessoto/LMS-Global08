const rolesPermitidos = new Set([
  "administradores",
  "responsables_institucion",
  "docentes",
  "estudiantes"
]);

function atenderUsuarios(solicitud, respuesta, ruta) {
  if (ruta !== "/api/usuarios/perfil") {
    return false;
  }

  if (solicitud.method !== "GET") {
    respuesta.setHeader("Allow", "GET");
    respuesta.writeHead(405);
    respuesta.end(JSON.stringify({ mensaje: "Metodo no permitido." }));
    return true;
  }

  const roles = [...new Set(solicitud.usuario.grupos)]
    .filter(rol => rolesPermitidos.has(rol));

  respuesta.writeHead(200);
  respuesta.end(JSON.stringify({
    usuario: {
      id: solicitud.usuario.id,
      roles
    }
  }));
  return true;
}

module.exports = { atenderUsuarios };
