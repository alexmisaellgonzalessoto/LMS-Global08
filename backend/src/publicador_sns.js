const { SNSClient, PublishCommand } = require("@aws-sdk/client-sns");

function crearPublicadorSns({ cuentaId = process.env.AWS_ACCOUNT_ID, cliente } = {}) {
  let sns = cliente;
  return {
    async enviar(temaArn, notificacion) {
      if (typeof cuentaId !== "string" || !/^[0-9]{12}$/.test(cuentaId)) throw new Error("La cuenta de notificaciones no esta configurada.");
      if (typeof temaArn !== "string" || !new RegExp(`^arn:aws:sns:us-east-2:${cuentaId}:[a-zA-Z0-9_-]{1,256}$`).test(temaArn) || /[\r\n]/.test(temaArn)) {
        throw new Error("El destino de notificaciones no es valido.");
      }
      const campos = ["id", "institucion_id", "destinatario_id", "titulo", "mensaje"];
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!notificacion || typeof notificacion !== "object" || Array.isArray(notificacion) || Object.keys(notificacion).some(campo => !campos.includes(campo)) ||
          ["id", "institucion_id", "destinatario_id"].some(campo => typeof notificacion[campo] !== "string" || !uuid.test(notificacion[campo])) ||
          typeof notificacion.titulo !== "string" || !notificacion.titulo.trim() || notificacion.titulo.length > 200 ||
          typeof notificacion.mensaje !== "string" || !notificacion.mensaje.trim() || notificacion.mensaje.length > 4000) {
        throw new Error("Los datos de la notificacion no son validos.");
      }
      sns ||= new SNSClient({ region: "us-east-2", maxAttempts: 2 });
      const resultado = await sns.send(new PublishCommand({
        TopicArn: temaArn,
        Message: `${notificacion.titulo}\n\n${notificacion.mensaje}`,
        MessageAttributes: {
          notificacion_id: { DataType: "String", StringValue: notificacion.id },
          institucion_id: { DataType: "String", StringValue: notificacion.institucion_id },
          destinatario_id: { DataType: "String", StringValue: notificacion.destinatario_id }
        }
      }), { abortSignal: AbortSignal.timeout(5000) });
      if (typeof resultado.MessageId !== "string" || !resultado.MessageId.trim() || resultado.MessageId.length > 100) {
        throw new Error("SNS no confirmo la recepcion de la notificacion.");
      }
      return { notificacion_id: notificacion.id, mensaje_id: resultado.MessageId };
    },
    cerrar() {
      sns?.destroy();
    }
  };
}

module.exports = { crearPublicadorSns };
