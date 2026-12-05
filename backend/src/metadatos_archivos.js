function validarMetadatosArchivo(contenido) {
  if (!contenido || typeof contenido !== "object" || Array.isArray(contenido) ||
      Object.keys(contenido).some(campo => !["nombre_original", "tipo_contenido", "tamano_bytes"].includes(campo)) ||
      typeof contenido.nombre_original !== "string" || !contenido.nombre_original.trim() || contenido.nombre_original.length > 255 ||
      /[\u0000-\u001f\u007f/\\]/.test(contenido.nombre_original) ||
      typeof contenido.tipo_contenido !== "string" || contenido.tipo_contenido.length > 255 ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(contenido.tipo_contenido) ||
      !Number.isSafeInteger(contenido.tamano_bytes) || contenido.tamano_bytes <= 0) {
    throw Object.assign(new Error("Los datos del archivo no son validos."), { estado: 400 });
  }
}

module.exports = { validarMetadatosArchivo };
