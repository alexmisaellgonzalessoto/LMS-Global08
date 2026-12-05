locals {
  paquete_eventos_tareas = "${path.module}/../../backend/dist/lambda/eventos_tareas.zip"
  entornos_eventos_tareas = {
    for etiqueta, id in var.instituciones_eventos_tareas : etiqueta => merge(local.entorno_avisos, {
      LMS_INSTITUCION_ID  = id
      EVENTOS_LIMITE      = "10"
      EVENTBRIDGE_BUS_ARN = aws_cloudwatch_event_bus.lms.arn
      SERVICIO            = "eventos_tareas"
    })
  }
}

resource "aws_cloudwatch_log_group" "eventos_tareas" {
  for_each = var.instituciones_eventos_tareas

  name              = "/lms-global08/${var.environment}/eventos_tareas/${each.key}"
  retention_in_days = 30
}

resource "aws_lambda_function" "eventos_tareas" {
  for_each = var.instituciones_eventos_tareas

  function_name    = "lms-global08-eventos-tareas-${each.key}-${var.environment}"
  description      = "Envia los eventos pendientes de tareas de la institucion configurada."
  role             = aws_iam_role.eventos_tareas[each.key].arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 256
  timeout          = 300
  filename         = local.paquete_eventos_tareas
  source_code_hash = fileexists(local.paquete_eventos_tareas) ? filebase64sha256(local.paquete_eventos_tareas) : null

  vpc_config {
    subnet_ids         = [aws_subnet.application_az1.id, aws_subnet.application_az2.id]
    security_group_ids = [aws_security_group.lambda_avisos.id]
  }

  environment {
    variables = local.entornos_eventos_tareas[each.key]
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.eventos_tareas[each.key].name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.paquete_eventos_tareas)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar el envio de eventos de tareas."
    }
    precondition {
      condition     = length(base64encode(jsonencode(local.entornos_eventos_tareas[each.key]))) <= 5460
      error_message = "La configuracion de eventos de tareas supera el limite de 4 KB de Lambda."
    }
  }

  depends_on = [
    aws_iam_role_policy.lambda_eventos_tareas,
    aws_vpc_endpoint.eventbridge,
    aws_vpc_security_group_egress_rule.avisos_to_aurora,
    aws_vpc_security_group_ingress_rule.aurora_from_avisos,
    aws_vpc_security_group_egress_rule.avisos_to_endpoints
  ]
}
