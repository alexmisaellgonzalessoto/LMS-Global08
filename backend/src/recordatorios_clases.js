const { conInstitucion } = require("./transacciones");

async function registrarRecordatorioClase(pool, institucionId, claseId) {
  if (typeof claseId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claseId)) {
    throw new Error("La clase del recordatorio no es valida.");
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const consulta = await cliente.query(`
      SELECT c.id, c.curso_id, c.titulo, curso.nombre FROM clases c
      JOIN cursos curso ON curso.institucion_id = c.institucion_id AND curso.id = c.curso_id
      JOIN instituciones i ON i.id = c.institucion_id
      WHERE c.institucion_id = $1 AND c.id = $2 AND curso.activo AND i.activa
        AND c.inicio > clock_timestamp() AND c.inicio <= clock_timestamp() + interval '15 minutes'
      FOR UPDATE OF c, curso
    `, [institucionId, claseId]);
    const clase = consulta.rows[0];
    if (!clase) return null;
    const nuevo = await cliente.query(`
      INSERT INTO recordatorios_clases (institucion_id, clase_id, inicio)
      SELECT institucion_id, id, inicio FROM clases WHERE institucion_id = $1 AND id = $2
      ON CONFLICT (institucion_id, clase_id, inicio) DO NOTHING RETURNING id
    `, [institucionId, claseId]);
    const existente = nuevo.rows.length ? nuevo : await cliente.query(`
      SELECT r.id FROM recordatorios_clases r JOIN clases c ON c.institucion_id = r.institucion_id AND c.id = r.clase_id
      WHERE r.institucion_id = $1 AND r.clase_id = $2 AND r.inicio = c.inicio
    `, [institucionId, claseId]);
    const recordatorioId = existente.rows[0].id;
    const resultado = await cliente.query(`
      INSERT INTO notificaciones (institucion_id, destinatario_id, evento_id, titulo, mensaje)
      SELECT p.institucion_id, p.usuario_id, $3, 'Clase por comenzar', $4
      FROM cursos_participantes p JOIN usuarios u ON u.institucion_id = p.institucion_id AND u.id = p.usuario_id
      WHERE p.institucion_id = $1 AND p.curso_id = $2 AND u.activo
        AND EXISTS (SELECT 1 FROM usuarios_roles r WHERE r.institucion_id = u.institucion_id AND r.usuario_id = u.id AND r.rol = p.rol)
      ON CONFLICT (institucion_id, destinatario_id, evento_id) DO NOTHING RETURNING id
    `, [institucionId, clase.curso_id, recordatorioId, `La clase «${clase.titulo}» del curso «${clase.nombre}» comienza en los proximos 15 minutos.`]);
    return { creadas: resultado.rows.length };
  });
}

module.exports = { registrarRecordatorioClase };
