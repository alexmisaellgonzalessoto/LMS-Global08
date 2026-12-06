const { conInstitucion } = require("./transacciones");

async function procesarAdjuntoCargado(pool, carga, comprobar) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!carga || carga.tipo_recurso !== "entregas" ||
      [carga.institucion_id, carga.recurso_id, carga.archivo_id].some(id => typeof id !== "string" || !uuid.test(id)) ||
      carga.clave_objeto !== `instituciones/${carga.institucion_id}/entregas/${carga.recurso_id}/archivos/${carga.archivo_id}` ||
      !Number.isSafeInteger(carga.tamano_bytes) || carga.tamano_bytes <= 0 || typeof comprobar !== "function") {
    throw new Error("Los datos del adjunto cargado no son validos.");
  }
  return conInstitucion(pool, carga.institucion_id, async cliente => {
    const consulta = await cliente.query(`
      SELECT a.id, a.clave_objeto, a.tipo_contenido, a.tamano_bytes::text AS tamano_bytes, a.estado
      FROM archivos_entrega a
      JOIN entregas e ON e.institucion_id = a.institucion_id AND e.id = a.entrega_id AND e.usuario_id = a.usuario_id
      JOIN tareas t ON t.institucion_id = e.institucion_id AND t.id = e.tarea_id
      JOIN cursos c ON c.institucion_id = t.institucion_id AND c.id = t.curso_id
      JOIN usuarios u ON u.institucion_id = a.institucion_id AND u.id = a.usuario_id
      JOIN instituciones i ON i.id = a.institucion_id
      WHERE a.institucion_id = $1 AND a.entrega_id = $2 AND a.id = $3
        AND a.clave_objeto = $4 AND c.activo AND i.activa AND u.activo AND t.publicada
      FOR UPDATE OF a FOR SHARE OF c, e, t
    `, [carga.institucion_id, carga.recurso_id, carga.archivo_id, carga.clave_objeto]);
    const adjunto = consulta.rows[0];
    if (!adjunto) return { estado: "ignorado" };
    if (adjunto.estado === "disponible") return { estado: "ya_disponible" };
    if (String(carga.tamano_bytes) !== adjunto.tamano_bytes) {
      throw new Error("El tamano del evento no coincide con el adjunto registrado.");
    }
    if (await comprobar(adjunto) !== true) throw new Error("No se confirmo el objeto del adjunto.");
    const actualizado = await cliente.query(`
      UPDATE archivos_entrega SET estado = 'disponible', disponible_en = clock_timestamp()
      WHERE institucion_id = $1 AND entrega_id = $2 AND id = $3 AND estado = 'pendiente'
      RETURNING id
    `, [carga.institucion_id, carga.recurso_id, carga.archivo_id]);
    if (actualizado.rows.length !== 1) throw new Error("No se pudo confirmar el adjunto cargado.");
    return { estado: "disponible" };
  });
}

module.exports = { procesarAdjuntoCargado };
