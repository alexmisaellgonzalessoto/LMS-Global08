const { conInstitucion } = require("./transacciones");

async function listarArchivos(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("El curso o cursor no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.length) throw Object.assign(new Error("No tiene acceso a los archivos."), { estado: 403 });
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
        AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[]))) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId, roles]);
    if (!curso.rows.length) return null;
    const verPendientes = gestiona || curso.rows[0].docente;
    let creadoEn = null;
    if (despues) {
      const cursor = await cliente.query("SELECT creado_en::text AS fecha FROM archivos_curso WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND ($4::boolean OR estado = 'disponible')", [institucionId, cursoId, despues, verPendientes]);
      if (!cursor.rows.length) throw Object.assign(new Error("El cursor no pertenece al listado autorizado."), { estado: 400 });
      creadoEn = cursor.rows[0].fecha;
    }
    const consulta = await cliente.query(`
      SELECT id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
      FROM archivos_curso WHERE institucion_id = $1 AND curso_id = $2 AND ($3::boolean OR estado = 'disponible')
        AND ($4::timestamptz IS NULL OR (creado_en, id) > ($4::timestamptz, $5::uuid))
      ORDER BY creado_en, id LIMIT 51
    `, [institucionId, cursoId, verPendientes, creadoEn, despues]);
    const archivos = consulta.rows.slice(0, 50);
    return { archivos, siguiente: consulta.rows.length > 50 ? archivos[49].id : null };
  });
}

async function registrarArchivo(pool, institucionId, cognitoSub, cursoId, contenido) {
  if (typeof cursoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursoId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["nombre_original", "tipo_contenido", "tamano_bytes"].includes(campo)) ||
      typeof contenido.nombre_original !== "string" || !contenido.nombre_original.trim() || contenido.nombre_original.length > 255 ||
      /[\u0000-\u001f\u007f/\\]/.test(contenido.nombre_original) ||
      typeof contenido.tipo_contenido !== "string" || contenido.tipo_contenido.length > 255 ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(contenido.tipo_contenido) ||
      !Number.isSafeInteger(contenido.tamano_bytes) || contenido.tamano_bytes <= 0) {
    throw Object.assign(new Error("Los datos del archivo no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para agregar materiales."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const resultado = await cliente.query(`
      INSERT INTO archivos_curso (institucion_id, curso_id, autor_id, nombre_original, tipo_contenido, tamano_bytes)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING id, curso_id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
    `, [institucionId, cursoId, usuarioId, contenido.nombre_original.trim(), contenido.tipo_contenido, String(contenido.tamano_bytes)]);
    return resultado.rows[0];
  });
}

async function conArchivoGestionado(pool, institucionId, cognitoSub, cursoId, archivoId, contenido, operacion) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, archivoId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length) {
    throw Object.assign(new Error("La solicitud de carga no es valida."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) throw Object.assign(new Error("No tiene permiso para cargar materiales."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes')) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    const consulta = await cliente.query(`
      SELECT id, curso_id, nombre_original, clave_objeto, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en FROM archivos_curso
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND (autor_id = $4 OR $5::boolean) FOR UPDATE
    `, [institucionId, cursoId, archivoId, usuarioId, gestiona]);
    const archivo = consulta.rows[0];
    if (!archivo) return null;
    return operacion(cliente, archivo);
  });
}

async function obtenerArchivoParaCarga(pool, institucionId, cognitoSub, cursoId, archivoId, contenido) {
  return conArchivoGestionado(pool, institucionId, cognitoSub, cursoId, archivoId, contenido, async (cliente, archivo) => {
    if (archivo.estado !== "pendiente") throw Object.assign(new Error("El archivo ya esta disponible y no admite otra carga."), { estado: 409 });
    return archivo;
  });
}

async function confirmarArchivo(pool, institucionId, cognitoSub, cursoId, archivoId, contenido, comprobar) {
  return conArchivoGestionado(pool, institucionId, cognitoSub, cursoId, archivoId, contenido, async (cliente, archivo) => {
    if (archivo.estado === "disponible") {
      const { clave_objeto, ...publico } = archivo;
      return publico;
    }
    await comprobar(archivo);
    const resultado = await cliente.query(`
      UPDATE archivos_curso SET estado = 'disponible', disponible_en = clock_timestamp()
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND estado = 'pendiente'
      RETURNING id, curso_id, nombre_original, tipo_contenido, tamano_bytes::text AS tamano_bytes, estado, creado_en, disponible_en
    `, [institucionId, cursoId, archivoId]);
    return resultado.rows[0];
  });
}

async function obtenerArchivoParaDescarga(pool, institucionId, cognitoSub, cursoId, archivoId) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, archivoId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("Los identificadores de descarga no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.length) throw Object.assign(new Error("No tiene acceso a los archivos."), { estado: 403 });
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
        AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes' AND 'docentes' = ANY($5::varchar[])) AS docente
      FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[]))) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId, roles]);
    if (!curso.rows.length) return null;
    const resultado = await cliente.query(`
      SELECT id, nombre_original, clave_objeto, tipo_contenido, tamano_bytes::text AS tamano_bytes FROM archivos_curso
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND estado = 'disponible' FOR SHARE
    `, [institucionId, cursoId, archivoId]);
    return resultado.rows[0] || null;
  });
}

module.exports = { listarArchivos, registrarArchivo, obtenerArchivoParaCarga, confirmarArchivo, obtenerArchivoParaDescarga };
