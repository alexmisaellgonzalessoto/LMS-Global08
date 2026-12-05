const { conInstitucion } = require("./transacciones");
const { validarMetadatosArchivo } = require("./metadatos_archivos");

async function conEntregaPropia(pool, institucionId, cognitoSub, cursoId, tareaId, operacion) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, tareaId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("El curso o la tarea no son validos."), { estado: 400 });
  }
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
    return operacion(cliente, usuarioId, entrega.rows[0].id);
  });
}

async function registrarAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, contenido) {
  validarMetadatosArchivo(contenido);
  return conEntregaPropia(pool, institucionId, cognitoSub, cursoId, tareaId, async (cliente, usuarioId, entregaId) => {
    const resultado = await cliente.query(`
      INSERT INTO archivos_entrega (institucion_id, entrega_id, usuario_id, nombre_original, tipo_contenido, tamano_bytes)
      SELECT $1, $2, $3, $4, $5, $6 FROM tareas
      WHERE institucion_id = $1 AND curso_id = $7 AND id = $8 AND publicada AND fecha_limite > clock_timestamp()
      RETURNING id, entrega_id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
    `, [institucionId, entregaId, usuarioId, contenido.nombre_original.trim(), contenido.tipo_contenido, String(contenido.tamano_bytes), cursoId, tareaId]);
    if (!resultado.rows.length) throw Object.assign(new Error("El plazo de entrega ya vencio."), { estado: 409 });
    return resultado.rows[0];
  });
}

async function conAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, contenido, operacion) {
  if (typeof archivoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(archivoId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length) {
    throw Object.assign(new Error("La solicitud de carga del adjunto no es valida."), { estado: 400 });
  }
  return conEntregaPropia(pool, institucionId, cognitoSub, cursoId, tareaId, async (cliente, usuarioId, entregaId) => {
    const consulta = await cliente.query(`
      SELECT id, entrega_id, nombre_original, clave_objeto, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en FROM archivos_entrega
      WHERE institucion_id = $1 AND entrega_id = $2 AND usuario_id = $3 AND id = $4 FOR UPDATE
    `, [institucionId, entregaId, usuarioId, archivoId]);
    const archivo = consulta.rows[0];
    if (!archivo) return null;
    return operacion(cliente, archivo);
  });
}

async function obtenerAdjuntoParaCarga(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, contenido) {
  return conAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, contenido, async (cliente, archivo) => {
    if (archivo.estado !== "pendiente") throw Object.assign(new Error("El adjunto ya esta disponible."), { estado: 409 });
    const ventana = await cliente.query(`
      SELECT LEAST(300, floor(extract(epoch FROM fecha_limite - clock_timestamp())))::integer AS segundos
      FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada
    `, [institucionId, cursoId, tareaId]);
    const segundos = ventana.rows[0]?.segundos;
    if (!Number.isInteger(segundos) || segundos < 1) throw Object.assign(new Error("El plazo ya no permite iniciar la carga."), { estado: 409 });
    return { ...archivo, vence_en_segundos: segundos };
  });
}

async function confirmarAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, contenido, comprobar) {
  return conAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, contenido, async (cliente, archivo) => {
    if (archivo.estado === "disponible") {
      const { clave_objeto, ...publico } = archivo;
      return publico;
    }
    const ventana = await cliente.query("SELECT 1 FROM tareas WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND publicada AND fecha_limite > clock_timestamp()", [institucionId, cursoId, tareaId]);
    if (!ventana.rows.length) throw Object.assign(new Error("El plazo de entrega ya vencio."), { estado: 409 });
    await comprobar(archivo);
    const resultado = await cliente.query(`
      UPDATE archivos_entrega a SET estado = 'disponible', disponible_en = clock_timestamp()
      FROM tareas t WHERE a.institucion_id = $1 AND a.id = $2 AND a.entrega_id = $4 AND a.estado = 'pendiente'
        AND t.institucion_id = a.institucion_id AND t.id = $3 AND t.curso_id = $5
        AND t.publicada AND t.fecha_limite > clock_timestamp()
      RETURNING a.id, a.entrega_id, a.nombre_original, a.tipo_contenido, a.tamano_bytes::text AS tamano_bytes, a.estado, a.creado_en, a.disponible_en
    `, [institucionId, archivoId, tareaId, archivo.entrega_id, cursoId]);
    if (!resultado.rows.length) throw Object.assign(new Error("El plazo vencio antes de confirmar la carga."), { estado: 409 });
    await cliente.query(`
      UPDATE entregas e SET entregada_en = a.disponible_en FROM archivos_entrega a
      WHERE e.institucion_id = $1 AND e.id = $2 AND a.institucion_id = e.institucion_id
        AND a.id = $3 AND a.entrega_id = e.id
    `, [institucionId, archivo.entrega_id, archivoId]);
    return resultado.rows[0];
  });
}

async function listarAdjuntosPropios(pool, institucionId, cognitoSub, cursoId, tareaId, despues = null) {
  if (despues !== null && (typeof despues !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(despues))) {
    throw Object.assign(new Error("El cursor de adjuntos no es valido."), { estado: 400 });
  }
  return conEntregaPropia(pool, institucionId, cognitoSub, cursoId, tareaId, async (cliente, usuarioId, entregaId) => {
    let creadoEn = null;
    if (despues) {
      const cursor = await cliente.query("SELECT creado_en::text AS fecha FROM archivos_entrega WHERE institucion_id = $1 AND entrega_id = $2 AND usuario_id = $3 AND id = $4", [institucionId, entregaId, usuarioId, despues]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece a la entrega propia."), { estado: 400 });
      creadoEn = cursor.rows[0].fecha;
    }
    const consulta = await cliente.query(`
      SELECT id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
      FROM archivos_entrega WHERE institucion_id = $1 AND entrega_id = $2 AND usuario_id = $3
        AND ($4::timestamptz IS NULL OR (creado_en, id) > ($4::timestamptz, $5::uuid))
      ORDER BY creado_en, id LIMIT 51
    `, [institucionId, entregaId, usuarioId, creadoEn, despues]);
    const archivos = consulta.rows.slice(0, 50);
    return { archivos, siguiente: consulta.rows.length > 50 ? archivos[49].id : null };
  });
}

async function obtenerAdjuntoPropioParaDescarga(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId) {
  return conAdjuntoPropio(pool, institucionId, cognitoSub, cursoId, tareaId, archivoId, {}, async (cliente, archivo) => {
    return archivo.estado === "disponible" ? archivo : null;
  });
}

module.exports = { registrarAdjuntoPropio, obtenerAdjuntoParaCarga, confirmarAdjuntoPropio, listarAdjuntosPropios, obtenerAdjuntoPropioParaDescarga };
