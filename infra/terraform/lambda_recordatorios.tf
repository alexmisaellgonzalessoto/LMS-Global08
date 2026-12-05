locals {
  paquete_recordatorios = "${path.module}/../../backend/dist/lambda/recordatorios.zip"
  entornos_recordatorios = {
    for etiqueta, id in var.instituciones_recordatorios : etiqueta => merge(local.entorno_avisos, {
      LMS_INSTITUCION_ID   = id
      RECORDATORIOS_LIMITE = "50"
      SERVICIO             = "recordatorios"
    })
  }
}

resource "aws_cloudwatch_log_group" "recordatorios" {
  for_each = var.instituciones_recordatorios

  name              = "/lms-global08/${var.environment}/recordatorios/${each.key}"
  retention_in_days = 30
}

resource "aws_lambda_function" "recordatorios" {
  for_each = var.instituciones_recordatorios

  function_name    = "lms-global08-recordatorios-${each.key}-${var.environment}"
  description      = "Genera recordatorios de clases para la institucion configurada."
  role             = aws_iam_role.recordatorios[each.key].arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 256
  timeout          = 60
  filename         = local.paquete_recordatorios
  source_code_hash = fileexists(local.paquete_recordatorios) ? filebase64sha256(local.paquete_recordatorios) : null

  vpc_config {
    subnet_ids         = [aws_subnet.application_az1.id, aws_subnet.application_az2.id]
    security_group_ids = [aws_security_group.lambda_avisos.id]
  }

  environment {
    variables = local.entornos_recordatorios[each.key]
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.recordatorios[each.key].name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.paquete_recordatorios)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar los recordatorios."
    }
    precondition {
      condition     = length(base64encode(jsonencode(local.entornos_recordatorios[each.key]))) <= 5460
      error_message = "La configuracion de recordatorios supera el limite de 4 KB de Lambda."
    }
  }

  depends_on = [
    aws_iam_role_policy.recordatorios,
    aws_vpc_security_group_egress_rule.avisos_to_aurora,
    aws_vpc_security_group_ingress_rule.aurora_from_avisos,
    aws_vpc_security_group_egress_rule.avisos_to_endpoints
  ]
}
