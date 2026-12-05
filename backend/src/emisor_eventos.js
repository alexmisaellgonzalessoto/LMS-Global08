const { EventBridgeClient, PutEventsCommand } = require("@aws-sdk/client-eventbridge");

function crearEmisorEventos({ busArn = process.env.EVENTBRIDGE_BUS_ARN, cliente } = {}) {
  let eventos = cliente;
  return {
    async enviarTareaPublicada(evento) {
      if (typeof busArn !== "string" || !/^arn:aws:events:us-east-2:[0-9]{12}:event-bus\/[a-zA-Z0-9_.-]{1,256}$/.test(busArn) || /[\r\n]/.test(busArn)) {
        throw new Error("El bus de eventos del proyecto no esta configurado.");
      }
      const campos = ["institucion_id", "evento_id", "tarea_id"];
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!evento || typeof evento !== "object" || Array.isArray(evento) || Object.keys(evento).some(campo => !campos.includes(campo)) ||
          campos.some(campo => typeof evento[campo] !== "string" || !uuid.test(evento[campo]))) {
        throw new Error("Los datos del evento de tarea publicada no son validos.");
      }
      eventos ||= new EventBridgeClient({ region: "us-east-2", maxAttempts: 2 });
      const resultado = await eventos.send(new PutEventsCommand({ Entries: [{
        EventBusName: busArn,
        Source: "lms.tareas",
        DetailType: "tarea_publicada",
        Detail: JSON.stringify({ institucion_id: evento.institucion_id, evento_id: evento.evento_id, tarea_id: evento.tarea_id })
      }] }), { abortSignal: AbortSignal.timeout(5000) });
      const entrada = resultado.Entries?.[0];
      if (resultado.FailedEntryCount !== 0 || resultado.Entries?.length !== 1 || !entrada || entrada.ErrorCode ||
          typeof entrada.EventId !== "string" || !entrada.EventId.trim()) {
        throw new Error("EventBridge no confirmo la recepcion del evento.");
      }
      return { evento_id: evento.evento_id, confirmacion_id: entrada.EventId };
    },
    cerrar() {
      eventos?.destroy();
    }
  };
}

module.exports = { crearEmisorEventos };
