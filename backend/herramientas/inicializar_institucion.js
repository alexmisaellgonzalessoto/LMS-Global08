const { lstat, readFile } = require("node:fs/promises");

function validarInicio(datos) {
  const uuid = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  const exacto = (v, claves) => v && typeof v === "object" && !Array.isArray(v) && JSON.stringify(Object.keys(v).sort()) === JSON.stringify([...claves].sort());
  const nombreValido = v => typeof v === "string" && v.trim().length > 0 && v.trim().length <= 200;
  const i = datos?.institucion, a = datos?.administrador;
  if (!exacto(datos, ["institucion", "administrador"]) || !exacto(i, ["id", "codigo", "nombre"]) ||
      !exacto(a, ["id", "cognito_sub", "correo", "nombre"]) || !uuid(i.id) || !uuid(a.id) || !uuid(a.cognito_sub) ||
      typeof i.codigo !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(i.codigo.trim()) || !nombreValido(i.nombre) || !nombreValido(a.nombre) ||
      typeof a.correo !== "string" || a.correo.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.correo.trim())) throw new Error("Los datos iniciales de institucion y administrador no son validos.");
  return { institucion: { id: i.id.toLowerCase(), codigo: i.codigo.trim().toUpperCase(), nombre: i.nombre.trim() },
    administrador: { id: a.id.toLowerCase(), cognito_sub: a.cognito_sub.toLowerCase(), correo: a.correo.trim().toLowerCase(), nombre: a.nombre.trim() } };
}

async function inicializarInstitucion(pool, entrada) {
  const { institucion: i, administrador: a } = validarInicio(entrada);
  const cliente = await pool.connect();
  let descartar;
  try {
    await cliente.query("BEGIN");
    await cliente.query("SELECT set_config('app.institucion_id', $1, true)", [i.id]);
    const nueva = await cliente.query("INSERT INTO public.instituciones (id, codigo, nombre) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id", [i.id, i.codigo, i.nombre]);
    const existente = (await cliente.query("SELECT codigo, nombre, activa FROM public.instituciones WHERE id = $1 FOR UPDATE", [i.id])).rows[0];
    if (!existente || existente.codigo !== i.codigo || existente.nombre !== i.nombre || existente.activa !== true) throw new Error("La institucion existente no coincide con el inicio solicitado.");
    if (nueva.rows.length) {
      await cliente.query("INSERT INTO public.usuarios (institucion_id, id, cognito_sub, correo, nombre) VALUES ($1, $2, $3, $4, $5)", [i.id, a.id, a.cognito_sub, a.correo, a.nombre]);
      await cliente.query("INSERT INTO public.usuarios_roles (institucion_id, usuario_id, rol) VALUES ($1, $2, 'administradores')", [i.id, a.id]);
    } else {
      const usuarios = (await cliente.query("SELECT id, cognito_sub, correo, nombre, activo FROM public.usuarios WHERE institucion_id = $1", [i.id])).rows;
      const u = usuarios[0];
      const roles = (await cliente.query("SELECT rol FROM public.usuarios_roles WHERE institucion_id = $1 AND usuario_id = $2 ORDER BY rol", [i.id, a.id])).rows;
      if (usuarios.length !== 1 || !u || u.id !== a.id || u.cognito_sub !== a.cognito_sub || u.correo !== a.correo || u.nombre !== a.nombre || u.activo !== true ||
          roles.length !== 1 || roles[0].rol !== "administradores") throw new Error("La institucion ya contiene datos diferentes. No se modificaron sus cuentas.");
    }
    await cliente.query("COMMIT");
    return { institucion_id: i.id, administrador_id: a.id, creada: nueva.rows.length === 1 };
  } catch (error) {
    try { await cliente.query("ROLLBACK"); } catch { descartar = true; }
    throw error;
  } finally { cliente.release(descartar); }
}

if (require.main === module) {
  (async () => {
    const [modo, archivo] = process.argv.slice(2);
    if (process.argv.length !== 4 || !["--plan", "--aplicar"].includes(modo)) throw new Error("Indique --plan o --aplicar y un archivo JSON de inicio.");
    const informacion = await lstat(archivo);
    if (!informacion.isFile() || informacion.size > 16384) throw new Error("El archivo de inicio no es valido.");
    const datos = validarInicio(JSON.parse(await readFile(archivo, "utf8")));
    if (modo === "--plan") {
      console.log(JSON.stringify({ conexion: false, institucion_id: datos.institucion.id, administrador_id: datos.administrador.id, rol: "administradores", requisito_cognito: "El usuario debe existir en Cognito con custom:institucion_id igual al identificador de esta institucion." }, null, 2)); return;
    }
    const { crearPool } = require("../src/base_datos");
    const pool = crearPool();
    try { console.log(JSON.stringify(await inicializarInstitucion(pool, datos))); } finally { await pool.end(); }
  })().catch(() => { console.error("No se pudo completar el inicio institucional. Revisa los datos, las migraciones, los permisos y la conexion TLS."); process.exitCode = 1; });
}

module.exports = { validarInicio, inicializarInstitucion };
