const { conInstitucion } = require("./transacciones");

async function listarArchivos(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("El curso o cursor no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.length) throw Object.assign(new Error("No tiene acceso a los archivos."), { estado: 403 });
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
        AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[]))) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId, roles]);
    if (!curso.rows.length) return null;
    const verPendientes = gestiona || curso.rows[0].docente;
    let creadoEn = null;
    if (despues) {
      const cursor = await cliente.query("SELECT creado_en::text AS fecha FROM archivos_curso WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND ($4::boolean OR estado = 'disponible')", [institucionId, cursoId, despues, verPendientes]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al listado autorizado."), { estado: 400 });
      creadoEn = cursor.rows[0].fecha;
    }
    const consulta = await cliente.query(`
      SELECT id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
      FROM archivos_curso WHERE institucion_id = $1 AND curso_id = $2 AND ($3::boolean OR estado = 'disponible')
        AND ($4::timestamptz IS NULL OR (creado_en, id) > ($4::timestamptz, $5::uuid))
      ORDER BY creado_en, id LIMIT 51
    `, [institucionId, cursoId, verPendientes, creadoEn, despues]);
    const archivos = consulta.rows.slice(0, 50);
    return { archivos, siguiente: consulta.rows.length > 50 ? archivos[49].id : null };
  });
}

module.exports = { listarArchivos };
