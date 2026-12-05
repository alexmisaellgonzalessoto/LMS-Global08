const { conInstitucion } = require("./transacciones");
const { validarMetadatosArchivo } = require("./metadatos_archivos");

async function registrarAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, contenido) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, tareaId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("El curso o la tarea no son validos."), { estado: 400 });
  }
  validarMetadatosArchivo(contenido);
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const rol = usuarioId && await cliente.query("SELECT 1 FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2 AND rol = 'estudiantes'", [institucionId, usuarioId]);
    if (!rol?.rows.length) throw Object.assign(new Error("Se requiere un estudiante activo para adjuntar archivos."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'estudiantes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const tarea = await cliente.query("SELECT id FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada FOR UPDATE", [institucionId, cursoId, tareaId]);
    if (!tarea.rows.length) return null;
    const entrega = await cliente.query("SELECT id FROM entregas WHERE institucion_id = $1 AND tarea_id = $2 AND usuario_id = $3 FOR UPDATE", [institucionId, tareaId, usuarioId]);
    if (!entrega.rows.length) return null;
    const resultado = await cliente.query(`
      INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes)
      SELECT $1, $2, $3, $4, $5, $6 FROM tareas
      WHERE institucion_id = $1 AND curso_id = $7 AND id = $8 AND publicada AND fecha_limite > clock_timestamp()
      RETURNING id, entrega_id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
    `, [institucionId, entrega.rows[0].id, usuarioId, contenido.nombre_original.trim(), contenido.tipo_contenido, String(contenido.tamano_bytes), cursoId, tareaId]);
    if (!resultado.rows.length) throw Object.assign(new Error("El plazo de entrega ya vencio."), { estado: 409 });
    return resultado.rows[0];
  });
}

module.exports = { registrarAdjuntoPropio };
