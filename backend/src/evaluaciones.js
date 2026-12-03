const { conInstitucion } = require("./transacciones");
const { interpretarHorario } = require("./horarios");

async function listarEvaluaciones(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("El curso o cursor no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id, COALESCE(array_agg(r.rol) FILTER (WHERE r.rol IS NOT NULL), ARRAY[]::varchar[]) AS roles
      FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      LEFT JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
      GROUP BY u.institucion_id, u.id
    `, [cognitoSub, institucionId]);
    const usuario = actor.rows[0];
    if (!usuario || !usuario.roles.length) {
      throw Object.assign(new Error("No tiene acceso a las evaluaciones."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
        AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id
            AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])))
    `, [institucionId, cursoId, gestiona, usuario.id, usuario.roles]);
    if (!curso.rows.length) return null;
    const verBorradores = gestiona || curso.rows[0].docente;
    let apertura = null;
    if (despues) {
      const cursor = await cliente.query("SELECT abre_en::text AS apertura FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND ($4::boolean OR publicada)", [institucionId, cursoId, despues, verBorradores]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al listado autorizado."), { estado: 400 });
      apertura = cursor.rows[0].apertura;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, descripcion, abre_en, cierra_en, publicada FROM evaluaciones
      WHERE institucion_id = $1 AND curso_id = $2 AND ($3::boolean OR publicada)
        AND ($4::timestamptz IS NULL OR (abre_en, id) > ($4::timestamptz, $5::uuid))
      ORDER BY abre_en, id LIMIT 51
    `, [institucionId, cursoId, verBorradores, apertura, despues]);
    const evaluaciones = resultado.rows.slice(0, 50);
    return { evaluaciones, siguiente: resultado.rows.length > 50 ? evaluaciones[49].id : null };
  });
}

async function guardarEvaluacion(pool, institucionId, cognitoSub, cursoId, contenido, evaluacionId = null) {
  const apertura = interpretarHorario(contenido?.abre_en);
  const cierre = interpretarHorario(contenido?.cierra_en);
  if (typeof cursoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursoId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["titulo", "descripcion", "abre_en", "cierra_en"].includes(campo)) ||
      typeof contenido.titulo !== "string" || !contenido.titulo.trim() || contenido.titulo.trim().length > 200 ||
      (Object.hasOwn(contenido, "descripcion") && (typeof contenido.descripcion !== "string" || contenido.descripcion.length > 4000)) ||
      !apertura || !cierre || cierre <= apertura || apertura.getTime() <= Date.now()) {
    throw Object.assign(new Error("Los datos u horarios de la evaluacion no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) {
      throw Object.assign(new Error("No tiene permiso para guardar evaluaciones."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p
          WHERE p.institucion_id = c.institucion_id AND p.curso_id = c.id
            AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    if (evaluacionId) {
      const existente = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, evaluacionId]);
      if (!existente.rows.length) return null;
    }
    const resultado = evaluacionId ? await cliente.query(`
      UPDATE evaluaciones SET titulo = $4, descripcion = $5, abre_en = $6::timestamptz, cierra_en = $7::timestamptz
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3
        AND NOT publicada AND abre_en > clock_timestamp() AND $6::timestamptz > clock_timestamp()
      RETURNING id, curso_id, titulo, descripcion, abre_en, cierra_en, publicada
    `, [institucionId, cursoId, evaluacionId, contenido.titulo.trim(), contenido.descripcion?.trim() || "", apertura.toISOString(), cierre.toISOString()]) : await cliente.query(`
      INSERT INTO evaluaciones (institucion_id, curso_id, autor_id, titulo, descripcion, abre_en, cierra_en)
      SELECT $1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz WHERE $6::timestamptz > clock_timestamp()
      RETURNING id, curso_id, titulo, descripcion, abre_en, cierra_en, publicada
    `, [institucionId, cursoId, usuarioId, contenido.titulo.trim(), contenido.descripcion?.trim() || "", apertura.toISOString(), cierre.toISOString()]);
    if (!resultado.rows.length) throw Object.assign(new Error("Solo se guardan borradores con apertura futura."), { estado: evaluacionId ? 409 : 400 });
    return resultado.rows[0];
  });
}

async function crearEvaluacion(pool, institucionId, cognitoSub, cursoId, contenido) {
  return guardarEvaluacion(pool, institucionId, cognitoSub, cursoId, contenido);
}

async function editarEvaluacion(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido) {
  if (typeof evaluacionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(evaluacionId)) {
    throw Object.assign(new Error("La evaluacion no es valida."), { estado: 400 });
  }
  return guardarEvaluacion(pool, institucionId, cognitoSub, cursoId, contenido, evaluacionId);
}

module.exports = { listarEvaluaciones, crearEvaluacion, editarEvaluacion };
