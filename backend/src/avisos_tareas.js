const { conInstitucion } = require("./transacciones");

async function registrarAvisosTareaPublicada(pool, evento) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const campos = ["institucion_id", "evento_id", "tarea_id"];
  if (!evento || typeof evento !== "object" || Array.isArray(evento) || Object.keys(evento).some(campo => !campos.includes(campo)) ||
      campos.some(campo => typeof evento[campo] !== "string" || !uuid.test(evento[campo]))) {
    throw new Error("Los datos del evento de tarea publicada no son validos.");
  }
  const { institucion_id: institucionId, evento_id: eventoId, tarea_id: tareaId } = evento;
  return conInstitucion(pool, institucionId, async cliente => {
    const consulta = await cliente.query(`
      SELECT t.id, t.curso_id, t.titulo, c.nombre FROM tareas t
      JOIN cursos c ON c.institucion_id = t.institucion_id AND c.id = t.curso_id
      JOIN instituciones i ON i.id = t.institucion_id
      WHERE t.institucion_id = $1 AND t.id = $2 AND t.publicada AND c.activo AND i.activa
      FOR SHARE OF t, c
    `, [institucionId, tareaId]);
    const tarea = consulta.rows[0];
    if (!tarea) return null;
    const resultado = await cliente.query(`
      INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje)
      SELECT p.institucion_id, p.usuario_id, $3, 'Nueva tarea publicada', $4
      FROM cursos_participantes p JOIN usuarios u ON u.institucion_id = p.institucion_id AND u.id = p.usuario_id
      WHERE p.institucion_id = $1 AND p.curso_id = $2 AND p.rol = 'estudiantes' AND u.activo
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id AND r.usuario_id = u.id AND r.rol = 'estudiantes')
      ON CONFLICT (institucion_id, destinatario_id, evento_id) DO NOTHING
      RETURNING id
    `, [institucionId, tarea.curso_id, eventoId, `Se publico la tarea «${tarea.titulo}» en el curso «${tarea.nombre}».`]);
    return { creadas: resultado.rows.length };
  });
}

module.exports = { registrarAvisosTareaPublicada };
