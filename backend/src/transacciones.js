async function conInstitucion(pool, institucionId, operacion) {
  if (typeof institucionId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(institucionId)) {
    throw new Error("La institucion debe tener un identificador UUID valido");
  }
  if (typeof operacion !== "function") {
    throw new TypeError("La operacion debe ser una funcion");
  }
  const cliente = await pool.connect();
  let descartar;
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT set_config('app.institucion_id', $1, true)", [institucionId]);
    const resultado = await operacion(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (error) {
    try {
      await cliente.query("ROLLBACK");
    } catch (errorReversion) {
      descartar = errorReversion;
    }
    throw error;
  } finally {
    cliente.release(descartar);
  }
}

module.exports = { conInstitucion };
