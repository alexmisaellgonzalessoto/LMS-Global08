const { conInstitucion } = require("./transacciones");

async function publicarEvaluacion(pool, institucionId, cognitoSub, cursoId, evaluacionId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, evaluacionId].some(id => typeof id !== "string" || !uuid.test(id)) ||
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
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para publicar evaluaciones."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const evaluacion = await cliente.query("SELECT id, titulo, abre_en, cierra_en, publicada FROM evaluaciones WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, evaluacionId]);
    if (!evaluacion.rows.length) return null;
    if (evaluacion.rows[0].publicada) return evaluacion.rows[0];
    const preguntas = await cliente.query(`
      SELECT p.id, count(o.id)::integer AS opciones,
        count(o.id) FILTER (WHERE o.correcta)::integer AS correctas,
        count(DISTINCT lower(trim(o.texto)))::integer AS textos
      FROM preguntas_evaluacion p LEFT JOIN opciones_pregunta o
        ON o.institucion_id = p.institucion_id AND o.pregunta_id = p.id
      WHERE p.institucion_id = $1 AND p.evaluacion_id = $2 GROUP BY p.id
    `, [institucionId, evaluacionId]);
    if (!preguntas.rows.length || preguntas.rows.some(pregunta => pregunta.opciones < 2 || pregunta.opciones > 6 || pregunta.correctas !== 1 || pregunta.textos !== pregunta.opciones)) {
      throw Object.assign(new Error("La evaluacion debe tener preguntas y opciones completas."), { estado: 409 });
    }
    const resultado = await cliente.query(`
      UPDATE evaluaciones SET publicada = true
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND NOT publicada AND abre_en > clock_timestamp()
      RETURNING id, titulo, abre_en, cierra_en, publicada
    `, [institucionId, cursoId, evaluacionId]);
    if (!resultado.rows.length) throw Object.assign(new Error("La apertura de la evaluacion ya paso."), { estado: 409 });
    return resultado.rows[0];
  });
}

module.exports = { publicarEvaluacion };
