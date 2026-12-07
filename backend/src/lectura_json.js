function leerJson(solicitud, { limite = 4096 } = {}) {
  if (!Number.isInteger(limite) || limite < 1 || limite > 131072) {
    return Promise.reject(new Error("El limite de lectura JSON no es valido."));
  }
  if (!/^application\/json(?:\s*;|$)/i.test(solicitud.headers["content-type"] || "")) {
    solicitud.resume();
    return Promise.reject(Object.assign(new Error("Se requiere contenido JSON."), { estado: 415 }));
  }
  return new Promise((resolve, reject) => {
    const fragmentos = [];
    let tamano = 0;
    solicitud.on("data", fragmento => {
      tamano += fragmento.length;
      if (tamano > limite) {
        fragmentos.length = 0;
        reject(Object.assign(new Error("El contenido supera el limite permitido."), { estado: 413 }));
      } else {
        fragmentos.push(fragmento);
      }
    });
    solicitud.once("end", () => {
      if (tamano > limite) return;
      try {
        resolve(JSON.parse(Buffer.concat(fragmentos).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("El contenido JSON no es valido."), { estado: 400 }));
      }
    });
    solicitud.once("error", () => reject(Object.assign(new Error("No se pudo leer la solicitud."), { estado: 400 })));
    solicitud.once("aborted", () => reject(Object.assign(new Error("La solicitud fue interrumpida."), { estado: 400 })));
  });
}

module.exports = { leerJson };
