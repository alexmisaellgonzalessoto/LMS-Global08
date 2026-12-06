locals {
  alarmas_archivos = {
    pendientes = {
      descripcion = "Hay eventos de archivos fallidos pendientes de revision."
      espacio     = "AWS/SQS"
      metrica     = "ApproximateNumberOfMessagesVisible"
      estadistica = "Maximum"
      dimensiones = { QueueName = aws_sqs_queue.archivos_fallidos.name }
    }
    destino = {
      descripcion = "Lambda no pudo guardar un evento de archivos en el destino de fallos."
      espacio     = "AWS/Lambda"
      metrica     = "DestinationDeliveryFailures"
      estadistica = "Sum"
      dimensiones = { FunctionName = aws_lambda_function.procesador_archivos.function_name }
    }
    descartados = {
      descripcion = "Lambda agoto los intentos o el tiempo de procesamiento de eventos de archivos."
      espacio     = "AWS/Lambda"
      metrica     = "AsyncEventsDropped"
      estadistica = "Sum"
      dimensiones = { FunctionName = aws_lambda_function.procesador_archivos.function_name }
    }
  }
}

resource "aws_cloudwatch_metric_alarm" "archivos" {
  for_each = local.alarmas_archivos

  alarm_name          = "lms-global08-archivos-${each.key}-${var.environment}"
  alarm_description   = each.value.descripcion
  namespace           = each.value.espacio
  metric_name         = each.value.metrica
  statistic           = each.value.estadistica
  dimensions          = each.value.dimensiones
  period              = 60
  evaluation_periods  = 1
  datapoints_to_alarm = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = var.archivos_alarmas_temas_sns

  lifecycle {
    precondition {
      condition = alltrue([
        for arn in var.archivos_alarmas_temas_sns :
        split(":", arn)[4] == split(":", aws_cloudwatch_event_bus.lms.arn)[4]
      ])
      error_message = "Los temas de las alarmas de archivos deben pertenecer a la cuenta del proyecto."
    }
  }
}
