resource "aws_cloudwatch_event_rule" "avisos_tareas" {
  name           = "lms-global08-avisos-tareas-${var.environment}"
  description    = "Dirige las tareas publicadas a la generacion de avisos."
  event_bus_name = aws_cloudwatch_event_bus.lms.name

  event_pattern = jsonencode({
    source        = ["lms.tareas"]
    "detail-type" = ["tarea_publicada"]
    account       = [split(":", aws_cloudwatch_event_bus.lms.arn)[4]]
    region        = [var.aws_region]
  })
}

resource "aws_lambda_permission" "eventbridge_avisos" {
  statement_id   = "PermitirAvisosDeTareas"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.avisos.function_name
  principal      = "events.amazonaws.com"
  source_arn     = aws_cloudwatch_event_rule.avisos_tareas.arn
  source_account = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
}

resource "aws_cloudwatch_event_target" "avisos" {
  event_bus_name = aws_cloudwatch_event_bus.lms.name
  rule           = aws_cloudwatch_event_rule.avisos_tareas.name
  target_id      = "avisos-tareas"
  arn            = aws_lambda_function.avisos.arn

  retry_policy {
    maximum_event_age_in_seconds = 3600
    maximum_retry_attempts       = 3
  }

  depends_on = [aws_lambda_permission.eventbridge_avisos]
}
