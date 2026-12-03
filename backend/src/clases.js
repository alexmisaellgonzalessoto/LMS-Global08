const { conInstitucion } = require("./transacciones");
const { interpretarHorario } = require("./horarios");

async function listarClases(pool, institucionId, cognitoSub, cursoId, despues = null) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (typeof cursoId !== "string" || !uuid.test(cursoId) ||
      (despues !== null && (typeof despues !== "string" || !uuid.test(despues)))) {
    throw Object.assign(new Error("El curso o cursor no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id, COALESCE(array_agg(r.rol) FILTER (WHERE r.rol IS NOT NULL), ARRAY[]::varchar[]) AS roles
      FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      LEFT JOIN usuarios_roles r ON r.institucion_id = u.institucion_id AND r.usuario_id = u.id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa
      GROUP BY u.institucion_id, u.id
    `, [cognitoSub, institucionId]);
    const usuario = actor.rows[0];
    if (!usuario || !usuario.roles.length) {
      throw Object.assign(new Error("No tiene acceso a las clases."), { estado: 403 });
    }
    const gestiona = usuario.roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[])
        ))
    `, [institucionId, cursoId, gestiona, usuario.id, usuario.roles]);
    if (!curso.rows.length) return null;
    let inicio = null;
    if (despues) {
      const cursor = await cliente.query("SELECT inicio::text AS inicio FROM clases WHERE institucion_id = $1 AND curso_id = $2 AND id = $3", [institucionId, cursoId, despues]);
      if (!cursor.rows.length) {
        throw Object.assign(new Error("El cursor no pertenece a este curso."), { estado: 400 });
      }
      inicio = cursor.rows[0].inicio;
    }
    const resultado = await cliente.query(`
      SELECT id, titulo, descripcion, inicio, fin FROM clases
      WHERE institucion_id = $1 AND curso_id = $2
        AND ($3::timestamptz IS NULL OR (inicio, id) > ($3::timestamptz, $4::uuid))
      ORDER BY inicio, id LIMIT 51
    `, [institucionId, cursoId, inicio, despues]);
    const clases = resultado.rows.slice(0, 50);
    return { clases, siguiente: resultado.rows.length > 50 ? clases[49].id : null };
  });
}

async function crearClase(pool, institucionId, cognitoSub, cursoId, contenido) {
  return guardarClase(pool, institucionId, cognitoSub, cursoId, contenido, null);
}

async function actualizarClase(pool, institucionId, cognitoSub, cursoId, claseId, contenido) {
  if (typeof claseId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claseId)) {
    throw Object.assign(new Error("El identificador de la clase no es valido."), { estado: 400 });
  }
  return guardarClase(pool, institucionId, cognitoSub, cursoId, contenido, claseId);
}

async function guardarClase(pool, institucionId, cognitoSub, cursoId, contenido, claseId) {
  const inicio = interpretarHorario(contenido?.inicio);
  const fin = interpretarHorario(contenido?.fin);
  if (typeof cursoId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursoId) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["titulo", "descripcion", "inicio", "fin"].includes(campo)) ||
      typeof contenido.titulo !== "string" || !contenido.titulo.trim() || contenido.titulo.trim().length > 200 ||
      (Object.hasOwn(contenido, "descripcion") && (typeof contenido.descripcion !== "string" || contenido.descripcion.length > 4000)) ||
      !inicio || !fin || fin <= inicio) {
    throw Object.assign(new Error("Los datos o el horario de la clase no son validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.cognito_sub = $1 AND u.institucion_id = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [cognitoSub, institucionId]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    if (!gestiona && !roles.includes("docentes")) {
      throw Object.assign(new Error("No tiene permiso para gestionar clases."), { estado: 403 });
    }
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (
          SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
            AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = 'docentes'
        )) FOR UPDATE OF c
    `, [institucionId, cursoId, gestiona, usuarioId]);
    if (!curso.rows.length) return null;
    if (claseId) {
      const resultado = await cliente.query(`
        UPDATE clases SET titulo = $1, descripcion = $2, inicio = $3, fin = $4
        WHERE institucion_id = $5 AND curso_id = $6 AND id = $7
        RETURNING id, curso_id, titulo, descripcion, inicio, fin
      `, [contenido.titulo.trim(), contenido.descripcion?.trim() || "", inicio.toISOString(), fin.toISOString(), institucionId, cursoId, claseId]);
      return resultado.rows[0] || null;
    }
    const resultado = await cliente.query(`
      INSERT INTO clases (institucion_id, curso_id, titulo, descripcion, inicio, fin)
      VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, curso_id, titulo, descripcion, inicio, fin
    `, [institucionId, cursoId, contenido.titulo.trim(), contenido.descripcion?.trim() || "", inicio.toISOString(), fin.toISOString()]);
    return resultado.rows[0];
  });
}

module.exports = { listarClases, crearClase, actualizarClase };
