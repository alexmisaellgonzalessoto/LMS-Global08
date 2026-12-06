const { conInstitucion } = require("./transacciones");

async function procesarMaterialCargado(pool, carga, comprobar) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!carga || carga.tipo_recurso !== "cursos" ||
      [carga.institucion_id, carga.recurso_id, carga.archivo_id].some(id => typeof id !== "string" || !uuid.test(id)) ||
      carga.clave_objeto !== `instituciones/${carga.institucion_id}/cursos/${carga.recurso_id}/archivos/${carga.archivo_id}` ||
      !Number.isSafeInteger(carga.tamano_bytes) || carga.tamano_bytes <= 0 || typeof comprobar !== "function") {
    throw new Error("Los datos del material cargado no son validos.");
  }
  return conInstitucion(pool, carga.institucion_id, async cliente => {
    const consulta = await cliente.query(`
      SELECT a.id, a.clave_objeto, a.tipo_contenido, a.tamano_bytes::text AS tamano_bytes, a.estado
      FROM archivos_curso a
      JOIN cursos c ON c.institucion_id = a.institucion_id AND c.id = a.curso_id
      JOIN instituciones i ON i.id = a.institucion_id
      WHERE a.institucion_id = $1 AND a.curso_id = $2 AND a.id = $3
        AND a.clave_objeto = $4 AND c.activo AND i.activa
      FOR UPDATE OF a FOR SHARE OF c
    `, [carga.institucion_id, carga.recurso_id, carga.archivo_id, carga.clave_objeto]);
    const material = consulta.rows[0];
    if (!material) return { estado: "ignorado" };
    if (material.estado === "disponible") return { estado: "ya_disponible" };
    if (String(carga.tamano_bytes) !== material.tamano_bytes) {
      throw new Error("El tamano del evento no coincide con el material registrado.");
    }
    if (await comprobar(material) !== true) throw new Error("No se confirmo el objeto del material.");
    const actualizado = await cliente.query(`
      UPDATE archivos_curso SET estado = 'disponible', disponible_en = clock_timestamp()
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND estado = 'pendiente'
      RETURNING id
    `, [carga.institucion_id, carga.recurso_id, carga.archivo_id]);
    if (actualizado.rows.length !== 1) throw new Error("No se pudo confirmar el material cargado.");
    return { estado: "disponible" };
  });
}

module.exports = { procesarMaterialCargado };
