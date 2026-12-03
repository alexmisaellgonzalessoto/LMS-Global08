const { conInstitucion } = require("./transacciones");

async function guardarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido, preguntaId = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["enunciado", "orden", "puntaje", "opciones"].includes(campo)) ||
      typeof contenido.enunciado !== "string" || !contenido.enunciado.trim() || contenido.enunciado.length > 4000 ||
      !Number.isInteger(contenido.orden) || contenido.orden < 1 || contenido.orden > 2147483647 ||
      typeof contenido.puntaje !== "number" || !Number.isFinite(contenido.puntaje) || contenido.puntaje <= 0 || contenido.puntaje > 99999.99 || Number(contenido.puntaje.toFixed(2)) !== contenido.puntaje ||
      !Array.isArray(contenido.opciones) || contenido.opciones.length < 2 || contenido.opciones.length > 6 ||
      contenido.opciones.some(opcion => !opcion || typeof opcion !== "object" || Array.isArray(opcion) ||
        Object.keys(opcion).length !== 2 || !Object.hasOwn(opcion, "texto") || !Object.hasOwn(opcion, "correcta") ||
        typeof opcion.texto !== "string" || !opcion.texto.trim() || opcion.texto.length > 2000 || typeof opcion.correcta !== "boolean") ||
      contenido.opciones.filter(opcion => opcion.correcta).length !== 1 ||
      new Set(contenido.opciones.map(opcion => opcion.texto.trim().toLowerCase())).size !== contenido.opciones.length) {
    throw Object.assign(new Error("La pregunta y sus opciones no son validas."), { estado: 400 });
  }
  try {
    return await conInstitucion(pool, institucionId, async cliente => {
      const actor = await cliente.query(`
        SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
        WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
      `, [cognitoSub, institucionId]);
      const usuarioId = actor.rows[0]?.id;
      const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
      const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
      if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para guardar preguntas."), { estado: 403 });
      const curso = await cliente.query(`
        SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
          AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
      `, [institucionId, cursoId, gestiona, usuarioId]);
      if (!curso.rows.length) return null;
      const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, evaluacionId]);
      if (!evaluacion.rows.length) return null;
      if (preguntaId) {
        const existente = await cliente.query("SELECT id FROM preguntas_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND id = $3 FOR UPDATE", [institucionId, evaluacionId, preguntaId]);
        if (!existente.rows.length) return null;
      }
      const resultado = preguntaId ? await cliente.query(`
        UPDATE preguntas_evaluacion p SET enunciado = $3, orden = $4, puntaje = $5
        FROM evaluaciones e WHERE p.institucion_id = $1 AND p.evaluacion_id = $2 AND p.id = $6
          AND e.institucion_id = p.institucion_id AND e.id = p.evaluacion_id
          AND NOT e.publicada AND e.abre_en > clock_timestamp()
        RETURNING p.id, p.enunciado, p.orden, p.puntaje
      `, [institucionId, evaluacionId, contenido.enunciado.trim(), contenido.orden, contenido.puntaje, preguntaId]) : await cliente.query(`
        INSERT INTO preguntas_evaluacion (institucion_id, evaluacion_id, enunciado, orden, puntaje)
        SELECT $1, $2, $3, $4, $5 FROM evaluaciones
        WHERE institucion_id = $1 AND id = $2 AND NOT publicada AND abre_en > clock_timestamp()
        RETURNING id, enunciado, orden, puntaje
      `, [institucionId, evaluacionId, contenido.enunciado.trim(), contenido.orden, contenido.puntaje]);
      if (!resultado.rows.length) throw Object.assign(new Error("Solo se editan borradores antes de su apertura."), { estado: 409 });
      const pregunta = resultado.rows[0];
      if (preguntaId) await cliente.query("DELETE FROM opciones_pregunta WHERE institucion_id = $1 AND pregunta_id = $2", [institucionId, preguntaId]);
      const opciones = [];
      for (const [indice, opcion] of contenido.opciones.entries()) {
        const creada = await cliente.query("INSERT INTO opciones_pregunta (institucion_id, pregunta_id, texto, orden, correcta) VALUES ($1, $2, $3, $4, $5) RETURNING id, texto, orden, correcta", [institucionId, pregunta.id, opcion.texto.trim(), indice + 1, opcion.correcta]);
        opciones.push(creada.rows[0]);
      }
      return { ...pregunta, puntaje: Number(pregunta.puntaje), opciones };
    });
  } catch (error) {
    if (error.code === "23505") throw Object.assign(new Error("La posicion de la pregunta ya esta ocupada."), { estado: 409 });
    throw error;
  }
}

async function agregarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido) {
  return guardarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido);
}

async function editarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, preguntaId, contenido) {
  if (typeof preguntaId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(preguntaId)) {
    throw Object.assign(new Error("La pregunta no es valida."), { estado: 400 });
  }
  return guardarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido, preguntaId);
}

async function listarPreguntasDocente(pool, institucionId, cognitoSub, cursoId, evaluacionId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("Los identificadores del cuestionario no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para consultar las preguntas."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR SHARE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    let orden = null;
    if (despues) {
      const cursor = await cliente.query("SELECT orden FROM preguntas_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND id = $3", [institucionId, evaluacionId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al cuestionario."), { estado: 400 });
      orden = cursor.rows[0].orden;
    }
    const resultado = await cliente.query(`
      SELECT id, enunciado, orden, puntaje FROM preguntas_evaluacion
      WHERE institucion_id = $1 AND evaluacion_id = $2 AND ($3::integer IS NULL OR orden > $3::integer)
      ORDER BY orden LIMIT 51
    `, [institucionId, evaluacionId, orden]);
    const preguntas = resultado.rows.slice(0, 50);
    const opciones = preguntas.length ? (await cliente.query("SELECT id, pregunta_id, texto, orden, correcta FROM opciones_pregunta WHERE institucion_id = $1 AND pregunta_id = ANY($2::uuid[]) ORDER BY pregunta_id, orden", [institucionId, preguntas.map(pregunta => pregunta.id)])).rows : [];
    return {
      preguntas: preguntas.map(pregunta => ({ ...pregunta, puntaje: Number(pregunta.puntaje),
        opciones: opciones.filter(opcion => opcion.pregunta_id === pregunta.id).map(({ pregunta_id, ...opcion }) => opcion) })),
      siguiente: resultado.rows.length > 50 ? preguntas[49].id : null
    };
  });
}

async function eliminarPregunta(pool, institucionId, cognitoSub, cursoId, evaluacionId, preguntaId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId, preguntaId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("Los identificadores de la pregunta no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para eliminar preguntas."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const existente = await cliente.query("SELECT id FROM preguntas_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND id = $3 FOR UPDATE", [institucionId, evaluacionId, preguntaId]);
    if (!existente.rows.length) return null;
    const borrador = await cliente.query("SELECT 1 FROM evaluaciones WHERE institucion_id = $1 AND id = $2 AND NOT publicada AND abre_en > clock_timestamp()", [institucionId, evaluacionId]);
    if (!borrador.rows.length) throw Object.assign(new Error("Solo se eliminan preguntas de borradores antes de su apertura."), { estado: 409 });
    await cliente.query("DELETE FROM opciones_pregunta WHERE institucion_id = $1 AND pregunta_id = $2", [institucionId, preguntaId]);
    const eliminada = await cliente.query(`DELETE FROM preguntas_evaluacion p USING evaluaciones e
      WHERE p.institucion_id = $1 AND p.evaluacion_id = $2 AND p.id = $3
        AND e.institucion_id = p.institucion_id AND e.id = p.evaluacion_id
        AND NOT e.publicada AND e.abre_en > clock_timestamp() RETURNING p.id`, [institucionId, evaluacionId, preguntaId]);
    if (!eliminada.rows.length) throw Object.assign(new Error("La evaluacion ya no admite eliminar preguntas."), { estado: 409 });
    return eliminada.rows[0];
  });
}

module.exports = { agregarPregunta, listarPreguntasDocente, editarPregunta, eliminarPregunta };
