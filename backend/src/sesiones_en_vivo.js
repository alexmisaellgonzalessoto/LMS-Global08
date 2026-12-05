const { conInstitucion } = require("./transacciones");

async function conSesionVisible(pool, institucionId, cognitoSub, cursoId, claseId, operacion) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, claseId].some(id => typeof id !== "string" || !uuid.test(id))) {
    throw Object.assign(new Error("El curso o la clase no es valido."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR SHARE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.length) throw Object.assign(new Error("No tiene acceso a las sesiones en vivo."), { estado: 403 });
    const gestiona = roles.some(rol => ["administradores", "responsables_institucion"].includes(rol));
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND ($3::boolean OR EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $4 AND p.rol = ANY($5::varchar[]))) FOR SHARE OF c
    `, [institucionId, cursoId, gestiona, usuarioId, roles]);
    if (!curso.rows.length) return null;
    const clase = await cliente.query("SELECT id FROM clases WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR SHARE", [institucionId, cursoId, claseId]);
    if (!clase.rows.length) return null;
    const sesion = await cliente.query(`
      SELECT id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en
      FROM sesiones_en_vivo WHERE institucion_id = $1 AND clase_id = $2 FOR SHARE
    `, [institucionId, claseId]);
    return sesion.rows[0] ? operacion(cliente, sesion.rows[0]) : null;
  });
}

async function consultarSesion(pool, institucionId, cognitoSub, cursoId, claseId) {
  return conSesionVisible(pool, institucionId, cognitoSub, cursoId, claseId, async (cliente, sesion) => sesion);
}

async function reproducirSesion(pool, institucionId, cognitoSub, cursoId, claseId, reproductor) {
  return conSesionVisible(pool, institucionId, cognitoSub, cursoId, claseId, async (cliente, sesion) => {
    if (sesion.estado !== "en_curso") throw Object.assign(new Error("La sesion no esta en curso."), { estado: 409 });
    const horario = await cliente.query("SELECT id FROM clases WHERE institucion_id = $1 AND id = $2 AND inicio <= clock_timestamp() AND fin > clock_timestamp()", [institucionId, claseId]);
    if (!horario.rows.length) throw Object.assign(new Error("La clase esta fuera de su horario."), { estado: 409 });
    const transmision = await cliente.query("SELECT flujo_arn FROM transmisiones_sesiones WHERE institucion_id = $1 AND sesion_id = $2", [institucionId, sesion.id]);
    if (!transmision.rows.length) throw Object.assign(new Error("La transmision de la sesion no esta preparada."), { estado: 409 });
    return reproductor.reproducir(transmision.rows[0].flujo_arn);
  });
}

async function conClaseDocente(pool, institucionId, cognitoSub, cursoId, claseId, contenido, operacion) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if ([cursoId, claseId].some(id => typeof id !== "string" || !uuid.test(id)) ||
      !contenido || typeof contenido !== "object" || Array.isArray(contenido) || Object.keys(contenido).length) {
    throw Object.assign(new Error("Indique un curso, una clase y un objeto JSON vacio validos."), { estado: 400 });
  }
  return conInstitucion(pool, institucionId, async cliente => {
    const actor = await cliente.query(`
      SELECT u.id FROM usuarios u JOIN instituciones i ON i.id = u.institucion_id
      WHERE u.institucion_id = $1 AND u.cognito_sub = $2 AND u.activo AND i.activa FOR UPDATE OF u
    `, [institucionId, cognitoSub]);
    const usuarioId = actor.rows[0]?.id;
    const roles = usuarioId ? (await cliente.query("SELECT rol FROM usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2", [institucionId, usuarioId])).rows.map(fila => fila.rol) : [];
    if (!roles.includes("docentes")) throw Object.assign(new Error("Solo un docente puede gestionar su sesion en vivo."), { estado: 403 });
    const curso = await cliente.query(`
      SELECT c.id FROM cursos c WHERE c.institucion_id = $1 AND c.id = $2 AND c.activo
        AND EXISTS (SELECT 1 FROM cursos_participantes p WHERE p.institucion_id = c.institucion_id
          AND p.curso_id = c.id AND p.usuario_id = $3 AND p.rol = 'docentes') FOR UPDATE OF c
    `, [institucionId, cursoId, usuarioId]);
    if (!curso.rows.length) return null;
    const clase = await cliente.query("SELECT id FROM clases WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 FOR UPDATE", [institucionId, cursoId, claseId]);
    if (!clase.rows.length) return null;
    return operacion(cliente, usuarioId);
  });
}

async function programarSesion(pool, institucionId, cognitoSub, cursoId, claseId, contenido) {
  return conClaseDocente(pool, institucionId, cognitoSub, cursoId, claseId, contenido, async (cliente, usuarioId) => {
    const sesion = await cliente.query(`
      INSERT INTO sesiones_en_vivo (institucion_id, clase_id, docente_id)
      SELECT institucion_id, id, $4 FROM clases
      WHERE institucion_id = $1 AND curso_id = $2 AND id = $3 AND fin > clock_timestamp()
      ON CONFLICT (institucion_id, clase_id) DO NOTHING
      RETURNING id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en
    `, [institucionId, cursoId, claseId, usuarioId]);
    if (!sesion.rows.length) throw Object.assign(new Error("La clase ya termino o tiene una sesion registrada."), { estado: 409 });
    return sesion.rows[0];
  });
}

async function iniciarSesion(pool, institucionId, cognitoSub, cursoId, claseId, contenido) {
  return conClaseDocente(pool, institucionId, cognitoSub, cursoId, claseId, contenido, async (cliente, usuarioId) => {
    const propia = await cliente.query("SELECT id FROM sesiones_en_vivo WHERE institucion_id = $1 AND clase_id = $2 AND docente_id = $3 FOR UPDATE", [institucionId, claseId, usuarioId]);
    if (!propia.rows.length) return null;
    const sesion = await cliente.query(`
      UPDATE sesiones_en_vivo s SET estado = 'en_curso', iniciada_en = COALESCE(s.iniciada_en, clock_timestamp())
      FROM clases c WHERE s.institucion_id = $1 AND s.clase_id = $2 AND s.docente_id = $3
        AND s.estado IN ('programada', 'en_curso') AND c.institucion_id = s.institucion_id AND c.id = s.clase_id
        AND c.inicio <= clock_timestamp() AND c.fin > clock_timestamp()
      RETURNING s.id, s.clase_id, s.docente_id, s.estado, s.creada_en, s.iniciada_en, s.finalizada_en
    `, [institucionId, claseId, usuarioId]);
    if (!sesion.rows.length) throw Object.assign(new Error("La sesion ya finalizo o esta fuera del horario de la clase."), { estado: 409 });
    return sesion.rows[0];
  });
}

async function finalizarSesion(pool, institucionId, cognitoSub, cursoId, claseId, contenido) {
  return conClaseDocente(pool, institucionId, cognitoSub, cursoId, claseId, contenido, async (cliente, usuarioId) => {
    const propia = await cliente.query(`
      SELECT id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en
      FROM sesiones_en_vivo WHERE institucion_id = $1 AND clase_id = $2 AND docente_id = $3 FOR UPDATE
    `, [institucionId, claseId, usuarioId]);
    const actual = propia.rows[0];
    if (!actual) return null;
    if (actual.estado === 'finalizada') return actual;
    if (actual.estado !== 'en_curso') throw Object.assign(new Error("La sesion debe iniciarse antes de finalizarla."), { estado: 409 });
    const sesion = await cliente.query(`
      UPDATE sesiones_en_vivo SET estado = 'finalizada', finalizada_en = clock_timestamp()
      WHERE institucion_id = $1 AND id = $2 AND docente_id = $3 AND estado = 'en_curso'
      RETURNING id, clase_id, docente_id, estado, creada_en, iniciada_en, finalizada_en
    `, [institucionId, actual.id, usuarioId]);
    return sesion.rows[0];
  });
}

module.exports = { consultarSesion, programarSesion, iniciarSesion, finalizarSesion, reproducirSesion };
