const { conInstitucion } = require("./transacciones");

async function inscribirParticipante(pool, institucionId, cognitoSub, cursoId, usuarioId, contenido) {
  return gestionarParticipante(pool, institucionId, cognitoSub, cursoId, usuarioId, contenido, false);
}

async function retirarParticipante(pool, institucionId, cognitoSub, cursoId, usuarioId) {
  return gestionarParticipante(pool, institucionId, cognitoSub, cursoId, usuarioId, null, true);
}

async function gestionarParticipante(pool, institucionId, cognitoSub, cursoId, usuarioId, contenido, retirar) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof usuarioId !== "string" || !uuid.test(usuarioId) ||
      (!retirar && (!contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length !== 1 ||
      !Object.hasOwn(contenido, "rol") || !["docentes", "estudiantes"].includes(contenido.rol)))) {
    throw Object.assign(new Error("La inscripcion no es valida."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const actorId = actor.rows[0]?.id;
    const permiso = actorId && await cliente.query(`
      SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2
        AND rol IN ('administradores', 'responsables_institucion') LIMIT 1
    `, [institucionId, actorId]);
    if (!permiso?.rows.length) {
      throw Object.assign(new Error("No tiene permiso para gestionar inscripciones."), { estado: 403 });
    }
    const usuario = await cliente.query("SELECT id, activo FROM usuarios WHERE institucion_id = $1 AND id = $2 FOR UPDATE", [institucionId, usuarioId]);
    const curso = await cliente.query("SELECT id, activo FROM cursos WHERE institucion_id = $1 AND id = $2 FOR UPDATE", [institucionId, cursoId]);
    if (!usuario.rows.length || !curso.rows.length) return null;
    if (retirar) {
      await cliente.query("DELETE FROM cursos_participantes WHERE institucion_id = $1 AND curso_id = $2 AND usuario_id = $3", [institucionId, cursoId, usuarioId]);
      return { curso_id: curso.rows[0].id, usuario_id: usuario.rows[0].id };
    }
    const rol = await cliente.query("SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2 AND rol = $3", [institucionId, usuarioId, contenido.rol]);
    if (!usuario.rows[0].activo || !curso.rows[0].activo || !rol.rows.length) {
      throw Object.assign(new Error("El usuario o curso no esta activo o falta el rol requerido."), { estado: 409 });
    }
    const resultado = await cliente.query(`
      INSERT INTO cursos_participantes (institucion_id, curso_id, usuario_id, rol) VALUES ($1, $2, $3, $4)
      ON CONFLICT (institucion_id, curso_id, usuario_id) DO UPDATE SET rol = EXCLUDED.rol
      RETURNING curso_id, usuario_id, rol
    `, [institucionId, cursoId, usuarioId, contenido.rol]);
    return resultado.rows[0];
  });
}

module.exports = { inscribirParticipante, retirarParticipante };
