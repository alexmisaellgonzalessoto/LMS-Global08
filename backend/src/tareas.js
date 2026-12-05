const { conInstitucion } = require("./transacciones");
const { interpretarHorario } = require("./horarios");

async function listarTareas(pool, institucionId, cognitoSub, cursoId, despues = null) {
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
      throw Object.assign(new Error("No tiene acceso a las tareas."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (
        SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])
      ) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])
        ))
    `, [institucionId, cursoId, gestiona, usuario.id, usuario.roles]);
    if (!curso.rows.length) return null;
    const verBorradores = gestiona || curso.rows[0].docente;
    let limite = null;
    if (despues) {
      const cursor = await cliente.query("SELECT fecha_limite::text AS limite FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND ($4::boolean OR publicada)", [institucionId, cursoId, despues, verBorradores]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al listado autorizado."), { estado: 400 });
      limite = cursor.rows[0].limite;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, descripcion, fecha_limite, publicada FROM tareas
      WHERE institucion_id = $1 AND curso_id = $2 AND ($3::boolean OR publicada)
        AND ($4::timestamptz IS NULL OR (fecha_limite, id) > ($4::timestamptz, $5::uuid))
      ORDER BY fecha_limite, id LIMIT 51
    `, [institucionId, cursoId, verBorradores, limite, despues]);
    const tareas = resultado.rows.slice(0, 50);
    return { tareas, siguiente: resultado.rows.length > 50 ? tareas[49].id : null };
  });
}

async function guardarTarea(pool, institucionId, cognitoSub, cursoId, contenido, tareaId = null) {
  const limite = interpretarHorario(contenido?.fecha_limite);
  if (typeof cursoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursoId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["titulo", "descripcion", "fecha_limite"].includes(campo)) ||
      typeof contenido.titulo !== "string" || !contenido.titulo.trim() || contenido.titulo.trim().length > 200 ||
      (Object.hasOwn(contenido, "descripcion") && (typeof contenido.descripcion !== "string" || contenido.descripcion.length > 10000)) ||
      !limite || limite.getTime() <= Date.now()) {
    throw Object.assign(new Error("Los datos o la fecha limite de la tarea no son validos."), { estado: 400 });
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
      throw Object.assign(new Error("No tiene permiso para guardar tareas."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes'
        )) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    if (tareaId) {
      const existente = await cliente.query("SELECT id FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, tareaId]);
      if (!existente.rows.length) return null;
    }
    const resultado = tareaId ? await cliente.query(`
      UPDATE tareas SET titulo = $4, descripcion = $5, fecha_limite = $6::timestamptz
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3
        AND NOT publicada AND $6::timestamptz > clock_timestamp()
      RETURNING id, curso_id, titulo, descripcion, fecha_limite, publicada
    `, [institucionId, cursoId, tareaId, contenido.titulo.trim(), contenido.descripcion?.trim() || "", limite.toISOString()]) : await cliente.query(`
      INSERT INTO tareas (institucion_id, curso_id, autor_id, titulo, descripcion, fecha_limite)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, curso_id, titulo, descripcion, fecha_limite, publicada
    `, [institucionId, cursoId, usuarioId, contenido.titulo.trim(), contenido.descripcion?.trim() || "", limite.toISOString()]);
    if (!resultado.rows.length) throw Object.assign(new Error("Solo se editan borradores con fecha limite futura."), { estado: 409 });
    return resultado.rows[0];
  });
}

async function publicarTarea(pool, institucionId, cognitoSub, cursoId, tareaId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) || typeof tareaId !== "string" || !uuid.test(tareaId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length !== 1 ||
      !Object.hasOwn(contenido, "publicada") || contenido.publicada !== true) {
    throw Object.assign(new Error("Los datos de publicacion no son validos."), { estado: 400 });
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
      throw Object.assign(new Error("No tiene permiso para publicar tareas."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes'
        )) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const tarea = await cliente.query("SELECT id, publicada FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, tareaId]);
    if (!tarea.rows.length) return null;
    const resultado = await cliente.query(`
      UPDATE tareas SET publicada = true
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3
        AND (publicada OR fecha_limite > clock_timestamp())
      RETURNING id, curso_id, titulo, fecha_limite, publicada
    `, [institucionId, cursoId, tareaId]);
    if (!resultado.rows.length) {
      throw Object.assign(new Error("La fecha limite de la tarea ya vencio."), { estado: 409 });
    }
    if (!tarea.rows[0].publicada) {
      await cliente.query(`
        INSERT INTO eventos_tareas_publicadas (institucion_id, tarea_id) VALUES ($1, $2)
        ON CONFLICT (institucion_id, tarea_id) DO NOTHING
      `, [institucionId, tareaId]);
    }
    return resultado.rows[0];
  });
}

async function crearTarea(pool, institucionId, cognitoSub, cursoId, contenido) {
  return guardarTarea(pool, institucionId, cognitoSub, cursoId, contenido);
}

async function editarTarea(pool, institucionId, cognitoSub, cursoId, tareaId, contenido) {
  if (typeof tareaId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tareaId)) {
    throw Object.assign(new Error("La tarea no es valida."), { estado: 400 });
  }
  return guardarTarea(pool, institucionId, cognitoSub, cursoId, contenido, tareaId);
}

module.exports = { listarTareas, crearTarea, publicarTarea, editarTarea };
