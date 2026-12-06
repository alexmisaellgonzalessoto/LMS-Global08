function interpretarEventosArchivos(evento, { bucket = process.env.S3_MATERIALES_BUCKET } = {}) {
  if (typeof bucket !== "string" || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) ||
      bucket === "lms-terraform-state-grupo8") {
    throw new Error("El almacenamiento de materiales no esta configurado.");
  }
  if (evento?.Event === "s3:TestEvent") {
    if (evento.Service !== "Amazon S3" || evento.Bucket !== bucket || Object.hasOwn(evento, "Records")) {
      throw new Error("El evento de prueba no pertenece al almacenamiento aprobado.");
    }
    return [];
  }
  if (!evento || typeof evento !== "object" || !Array.isArray(evento.Records) ||
      evento.Records.length < 1 || evento.Records.length > 100) {
    throw new Error("El aviso de archivos no contiene un lote valido.");
  }
  const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const ruta = new RegExp(`^instituciones/(${uuid})/(cursos|entregas)/(${uuid})/archivos/(${uuid})$`);
  return evento.Records.map(registro => {
    const objeto = registro?.s3?.object;
    if (registro?.eventSource !== "aws:s3" || registro.awsRegion !== "us-east-2" ||
        typeof registro.eventVersion !== "string" || !/^2\.[1-9][0-9]*$/.test(registro.eventVersion) ||
        registro.eventName !== "ObjectCreated:Put" ||
        registro.s3?.bucket?.name !== bucket || registro.s3.bucket.arn !== `arn:aws:s3:::${bucket}` ||
        typeof objeto?.key !== "string" || objeto.key.length > 3072 ||
        !Number.isSafeInteger(objeto.size) || objeto.size <= 0 ||
        typeof objeto.sequencer !== "string" || !/^[0-9a-fA-F]{1,128}$/.test(objeto.sequencer) ||
        (objeto.versionId !== undefined && (typeof objeto.versionId !== "string" || !objeto.versionId ||
          objeto.versionId.length > 1024 || /[\r\n\u0000]/.test(objeto.versionId)))) {
      throw new Error("El aviso no corresponde a una carga valida del almacenamiento aprobado.");
    }
    let clave;
    try {
      clave = decodeURIComponent(objeto.key.replace(/\+/g, " "));
    } catch {
      throw new Error("La ruta del archivo no tiene una codificacion valida.");
    }
    const partes = ruta.exec(clave);
    if (!partes) throw new Error("La ruta del archivo no pertenece a materiales o entregas del LMS.");
    return {
      bucket,
      clave_objeto: clave,
      institucion_id: partes[1],
      tipo_recurso: partes[2],
      recurso_id: partes[3],
      archivo_id: partes[4],
      tamano_bytes: objeto.size,
      secuencia: objeto.sequencer,
      version_id: objeto.versionId ?? null
    };
  });
}

module.exports = { interpretarEventosArchivos };
