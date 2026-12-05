resource "aws_cloudwatch_event_rule" "auditoria_tareas" {
  name           = "lms-global08-auditoria-tareas-${var.environment}"
  description    = "Dirige los eventos de tareas publicadas a la auditoria."
  event_bus_name = aws_cloudwatch_event_bus.lms.name

  event_pattern = jsonencode({
    source        = ["lms.tareas"]
    "detail-type" = ["tarea_publicada"]
    account       = [split(":", aws_cloudwatch_event_bus.lms.arn)[4]]
    region        = [var.aws_region]
  })
}

resource "aws_lambda_permission" "eventbridge_auditoria" {
  statement_id   = "PermitirAuditoriaDeTareas"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.auditoria.function_name
  principal      = "events.amazonaws.com"
  source_arn     = aws_cloudwatch_event_rule.auditoria_tareas.arn
  source_account = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
}

resource "aws_cloudwatch_event_target" "auditoria" {
  event_bus_name = aws_cloudwatch_event_bus.lms.name
  rule           = aws_cloudwatch_event_rule.auditoria_tareas.name
  target_id      = "auditoria-tareas"
  arn            = aws_lambda_function.auditoria.arn

  retry_policy {
    maximum_event_age_in_seconds = 3600
    maximum_retry_attempts       = 3
  }

  depends_on = [aws_lambda_permission.eventbridge_auditoria]
}
