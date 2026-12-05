const { crearPool } = require("./base_datos");
const { conInstitucion } = require("./transacciones");
const { registrarRecordatorioClase } = require("./recordatorios_clases");

async function ejecutarRecordatoriosClases({
  institucionId = process.env.LMS_INSTITUCION_ID,
  limite = process.env.RECORDATORIOS_LIMITE === undefined ? 50 : Number(process.env.RECORDATORIOS_LIMITE),
  abrirPool = crearPool
} = {}) {
  if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId) ||
      !Number.isInteger(limite) || limite < 1 || limite > 50) {
    throw new Error("Configure una institucion valida y un limite de entre una y cincuenta clases.");
  }
  const pool = await abrirPool();
  let fallo;
  try {
    const clases = await conInstitucion(pool, institucionId, async cliente => (await cliente.query(`
      SELECT c.id FROM clases c
      JOIN cursos curso ON curso.institucion_id = c.institucion_id AND curso.id = c.curso_id
      JOIN instituciones i ON i.id = c.institucion_id
      WHERE c.institucion_id = $1 AND curso.activo AND i.activa
        AND c.inicio > clock_timestamp() AND c.inicio <= clock_timestamp() + interval '15 minutes'
        AND NOT EXISTS (SELECT 1 FROM recordatorios_clases r WHERE r.institucion_id = c.institucion_id AND r.clase_id = c.id AND r.inicio = c.inicio)
      ORDER BY c.inicio, c.id LIMIT $2
    `, [institucionId, limite])).rows);
    let creadas = 0;
    for (const clase of clases) {
      const resultado = await registrarRecordatorioClase(pool, institucionId, clase.id);
      creadas += resultado?.creadas || 0;
    }
    return { clases_revisadas: clases.length, notificaciones_creadas: creadas };
  } catch (error) {
    fallo = error;
    throw error;
  } finally {
    try {
      await pool.end();
    } catch (error) {
      if (!fallo) throw error;
    }
  }
}

if (require.main === module) {
  ejecutarRecordatoriosClases().then(resultado => {
    console.log(JSON.stringify(resultado));
  }).catch(() => {
    console.error("No se pudieron generar los recordatorios de clases.");
    process.exitCode = 1;
  });
}

module.exports = { ejecutarRecordatoriosClases };
