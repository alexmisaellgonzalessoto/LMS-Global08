const { interpretarEventosArchivos } = require("./eventos_archivos_s3");
const { atenderEvento } = require("./receptor_archivos");

function crearRecuperadorArchivos({ arnFuncion, bucket = process.env.S3_MATERIALES_BUCKET, atender = atenderEvento } = {}) {
  return async registro => {
    if (typeof arnFuncion !== "string" ||
        !/^arn:aws:lambda:us-east-2:[0-9]{12}:function:lms-global08-procesador-archivos-(desarrollo|pruebas|produccion)$/.test(arnFuncion) ||
        typeof atender !== "function") {
      throw new Error("La configuracion de recuperacion de archivos no es valida.");
    }
    const contexto = registro?.requestContext;
    if (!registro || typeof registro !== "object" || Array.isArray(registro) || registro.version !== "1.0" ||
        ![arnFuncion, `${arnFuncion}:$LATEST`].includes(contexto?.functionArn) ||
        !["RetriesExhausted", "EventAgeExceeded"].includes(contexto?.condition)) {
      throw new Error("El registro no corresponde a un fallo recuperable del procesador aprobado.");
    }
    const archivos = interpretarEventosArchivos(registro.requestPayload, { bucket });
    if (archivos.length === 0) throw new Error("Los eventos de prueba no requieren recuperacion.");
    return atender(registro.requestPayload);
  };
}

module.exports = { crearRecuperadorArchivos };
