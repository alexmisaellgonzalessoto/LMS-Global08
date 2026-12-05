const { conInstitucion } = require("./transacciones");

async function consultarSesion(pool, institucionId, cognitoSub, cursoId, claseId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, claseId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("El curso o la clase no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.length) throw Object.assign(new Error("No tiene acceso a las sesiones en vivo."), { estado: 403 });
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[]))) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId, roles]);
    if (!curso.rows.length) return null;
    const clase = await cliente.query("SELECT id FROM clases WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR SHARE", [institucionId, cursoId, claseId]);
    if (!clase.rows.length) return null;
    const sesion = await cliente.query(`
      SELECT id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en
      FROM sesiones_en_vivo WHERE institucion_id = $1 AND clase_id = $2
    `, [institucionId, claseId]);
    return sesion.rows[0] || null;
  });
}

module.exports = { consultarSesion };
