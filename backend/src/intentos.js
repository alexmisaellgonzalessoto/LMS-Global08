const { conInstitucion } = require("./transacciones");

async function iniciarIntento(pool, institucionId, cognitoSub, cursoId, evaluacionId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("El curso o la evaluacion no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const rol = usuarioId && await cliente.query("SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2 AND rol = 'estudiantes'", [institucionId, usuarioId]);
    if (!rol?.rows.length) throw Object.assign(new Error("Se requiere un estudiante activo para rendir evaluaciones."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const resultado = await cliente.query(`
      INSERT INTO intentos_evaluacion (institucion_id, evaluacion_id, usuario_id, iniciado_en)
      SELECT $1, $2, $3, clock_timestamp() FROM evaluaciones
      WHERE institucion_id = $1 AND curso_id = $4 AND id = $2 AND publicada
        AND abre_en <= clock_timestamp() AND cierra_en > clock_timestamp()
      ON CONFLICT (institucion_id, evaluacion_id, usuario_id) DO UPDATE SET usuario_id = EXCLUDED.usuario_id
      RETURNING id, evaluacion_id, iniciado_en, finalizado_en
    `, [institucionId, evaluacionId, usuarioId, cursoId]);
    if (!resultado.rows.length) throw Object.assign(new Error("La evaluacion no esta dentro de su horario de disponibilidad."), { estado: 409 });
    return resultado.rows[0];
  });
}

async function consultarPreguntasIntento(pool, institucionId, cognitoSub, cursoId, evaluacionId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("Los identificadores de la consulta no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id
          AND r.usuario_id = u.id AND r.rol = 'estudiantes') FOR SHARE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) throw Object.assign(new Error("Se requiere un estudiante activo para consultar el intento."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR SHARE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR SHARE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const intento = await cliente.query("SELECT id, finalizado_en FROM intentos_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND usuario_id = $3 FOR SHARE", [institucionId, evaluacionId, usuarioId]);
    if (!intento.rows.length) return null;
    const ventana = await cliente.query("SELECT 1 FROM evaluaciones WHERE institucion_id = $1 AND id = $2 AND abre_en <= clock_timestamp() AND cierra_en > clock_timestamp()", [institucionId, evaluacionId]);
    if (intento.rows[0].finalizado_en || !ventana.rows.length) throw Object.assign(new Error("El intento no esta disponible para responder."), { estado: 409 });
    let orden = null;
    if (despues) {
      const cursor = await cliente.query("SELECT orden FROM preguntas_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND id = $3", [institucionId, evaluacionId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a esta evaluacion."), { estado: 400 });
      orden = cursor.rows[0].orden;
    }
    const resultado = await cliente.query(`
      SELECT p.id, p.enunciado, p.orden, p.puntaje, r.opcion_id AS opcion_seleccionada_id
      FROM preguntas_evaluacion p LEFT JOIN respuestas_evaluacion r
        ON r.institucion_id = p.institucion_id AND r.pregunta_id = p.id AND r.intento_id = $4
      WHERE p.institucion_id = $1 AND p.evaluacion_id = $2 AND ($3::integer IS NULL OR p.orden > $3::integer)
      ORDER BY p.orden LIMIT 51
    `, [institucionId, evaluacionId, orden, intento.rows[0].id]);
    const preguntas = resultado.rows.slice(0, 50);
    const opciones = preguntas.length ? (await cliente.query("SELECT id, pregunta_id, texto, orden FROM opciones_pregunta WHERE institucion_id = $1 AND pregunta_id = ANY($2::uuid[]) ORDER BY pregunta_id, orden", [institucionId, preguntas.map(pregunta => pregunta.id)])).rows : [];
    return {
      preguntas: preguntas.map(pregunta => ({ ...pregunta, puntaje: Number(pregunta.puntaje),
        opciones: opciones.filter(opcion => opcion.pregunta_id === pregunta.id).map(({ pregunta_id, ...opcion }) => opcion) })),
      siguiente: resultado.rows.length > 50 ? preguntas[49].id : null
    };
  });
}

async function guardarRespuestaIntento(pool, institucionId, cognitoSub, cursoId, evaluacionId, preguntaId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId, preguntaId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("Los identificadores de la consulta no son validos."), { estado: 400 });
  }
  if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).length !== 1 || typeof contenido.opcion_id !== "string" || !uuid.test(contenido.opcion_id)) {
    throw Object.assign(new Error("Se requiere solamente una opcion valida."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id
          AND r.usuario_id = u.id AND r.rol = 'estudiantes') FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) throw Object.assign(new Error("Se requiere un estudiante activo para consultar el intento."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const intento = await cliente.query("SELECT id, finalizado_en FROM intentos_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND usuario_id = $3 FOR UPDATE", [institucionId, evaluacionId, usuarioId]);
    if (!intento.rows.length) return null;
    const ventana = await cliente.query("SELECT 1 FROM evaluaciones WHERE institucion_id = $1 AND id = $2 AND abre_en <= clock_timestamp() AND cierra_en > clock_timestamp()", [institucionId, evaluacionId]);
    if (intento.rows[0].finalizado_en || !ventana.rows.length) throw Object.assign(new Error("El intento no esta disponible para responder."), { estado: 409 });
    const opcion = await cliente.query("SELECT o.id FROM opciones_pregunta o JOIN preguntas_evaluacion p ON p.institucion_id = o.institucion_id AND p.id = o.pregunta_id WHERE o.institucion_id = $1 AND p.evaluacion_id = $2 AND p.id = $3 AND o.id = $4", [institucionId, evaluacionId, preguntaId, contenido.opcion_id]);
    if (!opcion.rows.length) return null;
    const resultado = await cliente.query(`
      INSERT INTO respuestas_evaluacion (institucion_id, intento_id, evaluacion_id, pregunta_id, opcion_id, respondida_en)
      SELECT $1, $2, $3, $4, $5, clock_timestamp() FROM evaluaciones
      WHERE institucion_id = $1 AND id = $3 AND abre_en <= clock_timestamp() AND cierra_en > clock_timestamp()
      ON CONFLICT (institucion_id, intento_id, pregunta_id) DO UPDATE
        SET opcion_id = EXCLUDED.opcion_id, respondida_en = EXCLUDED.respondida_en
      RETURNING pregunta_id, opcion_id, respondida_en
    `, [institucionId, intento.rows[0].id, evaluacionId, preguntaId, contenido.opcion_id]);
    if (!resultado.rows.length) throw Object.assign(new Error("La evaluacion ya no admite respuestas."), { estado: 409 });
    return resultado.rows[0];
  });
}

async function finalizarIntento(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("Los identificadores de la consulta no son validos."), { estado: 400 });
  }
  if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).length !== 0) {
    throw Object.assign(new Error("La finalizacion no admite campos adicionales."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id
          AND r.usuario_id = u.id AND r.rol = 'estudiantes') FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) throw Object.assign(new Error("Se requiere un estudiante activo para consultar el intento."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const intento = await cliente.query("SELECT id, evaluacion_id, iniciado_en, finalizado_en FROM intentos_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND usuario_id = $3 FOR UPDATE", [institucionId, evaluacionId, usuarioId]);
    if (!intento.rows.length) return null;
    if (intento.rows[0].finalizado_en) return intento.rows[0];
    const resultado = await cliente.query(`
      WITH nota AS (
        SELECT round(100 * sum(CASE WHEN o.correcta THEN p.puntaje ELSE 0 END) / nullif(sum(p.puntaje), 0), 2) AS porcentaje
        FROM preguntas_evaluacion p
        LEFT JOIN respuestas_evaluacion r ON r.institucion_id = p.institucion_id AND r.pregunta_id = p.id AND r.intento_id = $3
        LEFT JOIN opciones_pregunta o ON o.institucion_id = r.institucion_id AND o.pregunta_id = r.pregunta_id AND o.id = r.opcion_id
        WHERE p.institucion_id = $1 AND p.evaluacion_id = $2
      )
      UPDATE intentos_evaluacion i SET finalizado_en = clock_timestamp(), porcentaje = n.porcentaje
      FROM nota n, evaluaciones e
      WHERE i.institucion_id = $1 AND i.id = $3 AND i.finalizado_en IS NULL
        AND e.institucion_id = i.institucion_id AND e.id = i.evaluacion_id
        AND e.abre_en <= clock_timestamp() AND n.porcentaje IS NOT NULL
      RETURNING i.id, i.evaluacion_id, i.iniciado_en, i.finalizado_en
    `, [institucionId, evaluacionId, intento.rows[0].id]);
    if (!resultado.rows.length) throw Object.assign(new Error("El intento no puede finalizarse."), { estado: 409 });
    return resultado.rows[0];
  });
}

async function consultarResultadoIntento(pool, institucionId, cognitoSub, cursoId, evaluacionId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("Los identificadores de la consulta no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id
          AND r.usuario_id = u.id AND r.rol = 'estudiantes') FOR SHARE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    if (!usuarioId) throw Object.assign(new Error("Se requiere un estudiante activo para consultar el intento."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR SHARE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR SHARE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    const intento = await cliente.query("SELECT id, evaluacion_id, iniciado_en, finalizado_en, porcentaje FROM intentos_evaluacion WHERE institucion_id = $1 AND evaluacion_id = $2 AND usuario_id = $3 FOR SHARE", [institucionId, evaluacionId, usuarioId]);
    if (!intento.rows.length) return null;
    const cierre = await cliente.query("SELECT 1 FROM evaluaciones WHERE institucion_id = $1 AND id = $2 AND cierra_en <= clock_timestamp()", [institucionId, evaluacionId]);
    if (!intento.rows[0].finalizado_en || !cierre.rows.length) throw Object.assign(new Error("El resultado requiere un intento finalizado y una evaluacion cerrada."), { estado: 409 });
    return { ...intento.rows[0], porcentaje: Number(intento.rows[0].porcentaje) };
  });
}

module.exports = { iniciarIntento, consultarPreguntasIntento, guardarRespuestaIntento, finalizarIntento, consultarResultadoIntento };
