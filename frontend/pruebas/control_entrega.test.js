import assert from "node:assert/strict";
import { test } from "node:test";
import { crearControlEntrega } from "../src/control_entrega.js";

const id = numero => `00000000-0000-4000-8000-${String(numero).padStart(12, "0")}`;
const tarea = { id: id(2), titulo: "Tarea de prueba", fecha_limite: "2026-12-08T12:00:00.000Z", publicada: true };
const registro = contenido => ({ entrega: { id: id(3), tarea_id: id(2), usuario_id: id(4), contenido, entregada_en: "2026-12-07T12:00:00.000Z" } });
const fallo = estado => Object.assign(new Error("detalle-privado"), { estado });

function preparar(cambios = {}) {
  let ahora = Date.parse("2026-12-07T12:00:00.000Z");
  const vistas = [];
  const accesos = [];
  const envios = [];
  const api = {
    consultarEntrega: async () => { throw fallo(404); },
    guardarEntrega: async (cursoId, tareaId, contenido) => { envios.push({ cursoId, tareaId, contenido }); return registro(contenido.trim()); },
    ...cambios
  };
  const control = crearControlEntrega({ api, mostrar: vista => vistas.push(vista), reloj: () => ahora, alPerderAcceso: estado => accesos.push(estado) });
  return { control, vistas, accesos, envios, avanzar: tiempo => { ahora += tiempo; } };
}

test("Una entrega ausente permite escribir sin enviar nada automaticamente", async () => {
  const ctx = preparar();
  assert.equal(await ctx.control.abrir(id(1), tarea, id(4)), true);
  assert.equal(ctx.vistas.at(-1).entrega, null);
  assert.equal(ctx.vistas.at(-1).editable, true);
  assert.equal(ctx.vistas.at(-1).puedeEnviar, false);
  ctx.control.editar("Mi respuesta");
  assert.equal(ctx.vistas.at(-1).puedeEnviar, true);
  assert.equal(ctx.envios.length, 0);
});

test("Consulta y actualiza la respuesta mostrando solo lo que confirma el backend", async () => {
  const ctx = preparar({ consultarEntrega: async () => registro("Respuesta anterior") });
  await ctx.control.abrir(id(1), tarea, id(4));
  assert.equal(ctx.vistas.at(-1).contenido, "Respuesta anterior");
  ctx.control.editar(" Nueva respuesta ");
  assert.equal(await ctx.control.guardar(), true);
  assert.deepEqual(ctx.envios, [{ cursoId: id(1), tareaId: id(2), contenido: " Nueva respuesta " }]);
  assert.equal(ctx.vistas.at(-1).estado, "guardada");
  assert.equal(ctx.vistas.at(-1).contenido, "Nueva respuesta");
  assert.equal(ctx.vistas.at(-1).entrega.entregada_en, "2026-12-07T12:00:00.000Z");
});

test("Impide envios simultaneos y no cambia el texto durante la solicitud", async () => {
  let resolver;
  let envios = 0;
  const ctx = preparar({ guardarEntrega: () => { envios++; return new Promise(resolve => { resolver = resolve; }); } });
  await ctx.control.abrir(id(1), tarea, id(4));
  ctx.control.editar("Respuesta");
  const pendiente = ctx.control.guardar();
  assert.equal(await ctx.control.guardar(), false);
  assert.equal(ctx.control.editar("Otro texto"), false);
  assert.equal(ctx.vistas.at(-1).puedeEnviar, false);
  resolver(registro("Respuesta"));
  assert.equal(await pendiente, true);
  assert.equal(envios, 1);
});

test("Un cierre de plazo local o confirmado por el servidor conserva el texto sin reenviar", async () => {
  const local = preparar();
  await local.control.abrir(id(1), tarea, id(4));
  local.control.editar("Texto pendiente");
  local.avanzar(86400001);
  assert.equal(await local.control.guardar(), false);
  assert.equal(local.envios.length, 0);
  assert.equal(local.vistas.at(-1).vencida, true);
  assert.equal(local.vistas.at(-1).contenido, "Texto pendiente");
  let envios = 0;
  const remoto = preparar({ guardarEntrega: async () => { envios++; throw fallo(409); } });
  await remoto.control.abrir(id(1), tarea, id(4));
  remoto.control.editar("Texto pendiente");
  assert.equal(await remoto.control.guardar(), false);
  assert.equal(remoto.vistas.at(-1).vencida, true);
  assert.equal(await remoto.control.guardar(), false);
  assert.equal(envios, 1);
});

test("Una respuesta perdida obliga a consultar el registro antes de otro envio", async () => {
  let guardada = null;
  let envios = 0;
  const ctx = preparar({
    consultarEntrega: async () => { if (guardada) return registro(guardada); throw fallo(404); },
    guardarEntrega: async (_curso, _tarea, contenido) => { envios++; guardada = contenido; throw fallo(0); }
  });
  await ctx.control.abrir(id(1), tarea, id(4));
  ctx.control.editar("Respuesta registrada sin confirmacion");
  assert.equal(await ctx.control.guardar(), false);
  assert.equal(ctx.vistas.at(-1).contenido, guardada);
  assert.equal(ctx.vistas.at(-1).puedeEnviar, false);
  assert.equal(await ctx.control.guardar(), false);
  assert.equal(envios, 1);
  assert.equal(await ctx.control.consultar(), true);
  assert.equal(ctx.vistas.at(-1).entrega.contenido, guardada);
  assert.equal(ctx.vistas.at(-1).puedeEnviar, true);
  assert.equal(envios, 1);
});

test("Consultar de nuevo no reemplaza un texto editado por una entrega anterior", async () => {
  const ctx = preparar({ consultarEntrega: async () => registro("Version anterior") });
  await ctx.control.abrir(id(1), tarea, id(4));
  ctx.control.editar("Cambios sin enviar");
  await ctx.control.consultar();
  assert.equal(ctx.vistas.at(-1).contenido, "Cambios sin enviar");
  assert.equal(ctx.vistas.at(-1).entrega.contenido, "Version anterior");
});

test("No muestra entregas de otro estudiante ni las mezcla con otra tarea", async () => {
  for (const cambios of [{ usuario_id: id(5) }, { tarea_id: id(6) }]) {
    const ajena = registro("respuesta-privada");
    Object.assign(ajena.entrega, cambios);
    const ctx = preparar({ consultarEntrega: async () => ajena });
    assert.equal(await ctx.control.abrir(id(1), tarea, id(4)), false);
    assert.ok(!JSON.stringify(ctx.vistas).includes("respuesta-privada"));
    assert.equal(ctx.vistas.at(-1).puedeEnviar, false);
  }
});

test("La limpieza de sesion impide que una respuesta tardia vuelva a mostrar el contenido", async () => {
  let resolver;
  const ctx = preparar({ guardarEntrega: () => new Promise(resolve => { resolver = resolve; }) });
  await ctx.control.abrir(id(1), tarea, id(4));
  ctx.control.editar("Contenido privado");
  const pendiente = ctx.control.guardar();
  ctx.control.limpiar();
  resolver(registro("Contenido privado"));
  assert.equal(await pendiente, false);
  assert.equal(ctx.vistas.at(-1).tarea, null);
  assert.equal(ctx.vistas.at(-1).contenido, "");
  assert.equal(ctx.vistas.at(-1).entrega, null);
});

test("Perder permisos limpia el texto antes de avisar al control de acceso", async () => {
  for (const estado of [401, 403]) {
    const ctx = preparar({ guardarEntrega: async () => { throw fallo(estado); } });
    await ctx.control.abrir(id(1), tarea, id(4));
    ctx.control.editar("No conservar sin permiso");
    assert.equal(await ctx.control.guardar(), false);
    assert.equal(ctx.vistas.at(-1).contenido, "");
    assert.equal(ctx.vistas.at(-1).entrega, null);
    assert.deepEqual(ctx.accesos, [estado]);
  }
});

test("Rechaza borradores, identificadores invalidos y respuestas vacias o demasiado largas", async () => {
  const ctx = preparar();
  assert.equal(await ctx.control.abrir(id(1), { ...tarea, publicada: false }, id(4)), false);
  assert.equal(await ctx.control.abrir("invalido", tarea, id(4)), false);
  assert.equal(await ctx.control.guardar(), false);
  await ctx.control.abrir(id(1), tarea, id(4));
  assert.equal(ctx.control.editar("a".repeat(20001)), false);
  ctx.control.editar("   ");
  assert.equal(await ctx.control.guardar(), false);
  assert.equal(ctx.envios.length, 0);
});

test("No confirma un envio si el backend devuelve un recibo de otra tarea", async () => {
  const ctx = preparar({ guardarEntrega: async () => ({ entrega: { ...registro("Ajeno").entrega, tarea_id: id(8) } }) });
  await ctx.control.abrir(id(1), tarea, id(4));
  ctx.control.editar("Texto que debe conservarse");
  assert.equal(await ctx.control.guardar(), false);
  assert.equal(ctx.vistas.at(-1).contenido, "Texto que debe conservarse");
  assert.equal(ctx.vistas.at(-1).puedeEnviar, false);
  assert.equal(ctx.vistas.at(-1).entrega, null);
});
