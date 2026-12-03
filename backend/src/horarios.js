function interpretarHorario(valor) {
  const partes = typeof valor === "string" && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(valor);
  if (!partes) return null;
  const [, anio, mes, dia, hora, minuto, segundo, , zona] = partes;
  const dias = new Date(Date.UTC(Number(anio), Number(mes), 0)).getUTCDate();
  if (Number(anio) < 1970 || Number(mes) < 1 || Number(mes) > 12 || Number(dia) < 1 || Number(dia) > dias ||
      Number(hora) > 23 || Number(minuto) > 59 || Number(segundo) > 59) return null;
  if (zona !== "Z") {
    const horasZona = Number(zona.slice(1, 3));
    const minutosZona = Number(zona.slice(4));
    if (horasZona > 14 || minutosZona > 59 || (horasZona === 14 && minutosZona !== 0)) return null;
  }
  const fecha = new Date(valor);
  return Number.isFinite(fecha.getTime()) ? fecha : null;
}

module.exports = { interpretarHorario };
