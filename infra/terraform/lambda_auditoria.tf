locals {
  paquete_auditoria = "${path.module}/../../backend/dist/lambda/auditoria.zip"
}

resource "aws_cloudwatch_log_group" "auditoria" {
  name              = "/lms-global08/${var.environment}/auditoria"
  retention_in_days = 30
}

resource "aws_lambda_function" "auditoria" {
  function_name    = "lms-global08-auditoria-${var.environment}"
  description      = "Registra identificadores y fechas de eventos del LMS."
  role             = aws_iam_role.auditoria.arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 128
  timeout          = 10
  filename         = local.paquete_auditoria
  source_code_hash = fileexists(local.paquete_auditoria) ? filebase64sha256(local.paquete_auditoria) : null

  environment {
    variables = {
      AWS_ACCOUNT_ID = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
    }
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.auditoria.name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.paquete_auditoria)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar la auditoria."
    }
  }

  depends_on = [aws_iam_role_policy.auditoria_registros]
}
