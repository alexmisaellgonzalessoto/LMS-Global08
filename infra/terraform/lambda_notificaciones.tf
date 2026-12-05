locals {
  paquete_notificaciones = "${path.module}/../../backend/dist/lambda/notificaciones.zip"
  entornos_notificaciones = {
    for etiqueta, configuracion in var.instituciones_notificaciones : etiqueta => merge(local.entorno_avisos, {
      LMS_INSTITUCION_ID    = configuracion.institucion_id
      NOTIFICACIONES_LIMITE = "10"
      SERVICIO              = "notificaciones"
    })
  }
}

resource "aws_cloudwatch_log_group" "notificaciones" {
  for_each = var.instituciones_notificaciones

  name              = "/lms-global08/${var.environment}/notificaciones/${each.key}"
  retention_in_days = 30
}

resource "aws_lambda_function" "notificaciones" {
  for_each = var.instituciones_notificaciones

  function_name    = "lms-global08-notificaciones-${each.key}-${var.environment}"
  description      = "Envia las notificaciones pendientes de la institucion configurada."
  role             = aws_iam_role.notificaciones[each.key].arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 256
  timeout          = 300
  filename         = local.paquete_notificaciones
  source_code_hash = fileexists(local.paquete_notificaciones) ? filebase64sha256(local.paquete_notificaciones) : null

  vpc_config {
    subnet_ids         = [aws_subnet.application_az1.id, aws_subnet.application_az2.id]
    security_group_ids = [aws_security_group.lambda_avisos.id]
  }

  environment {
    variables = local.entornos_notificaciones[each.key]
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.notificaciones[each.key].name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition = alltrue([
        for arn in each.value.temas_sns : split(":", arn)[4] == split(":", aws_cloudwatch_event_bus.lms.arn)[4]
      ])
      error_message = "Los temas SNS deben pertenecer a la cuenta del proyecto."
    }
    precondition {
      condition     = fileexists(local.paquete_notificaciones)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar las notificaciones."
    }
    precondition {
      condition     = length(base64encode(jsonencode(local.entornos_notificaciones[each.key]))) <= 5460
      error_message = "La configuracion de notificaciones supera el limite de 4 KB de Lambda."
    }
  }

  depends_on = [
    aws_iam_role_policy.notificaciones,
    aws_vpc_endpoint.sns,
    aws_vpc_security_group_egress_rule.avisos_to_aurora,
    aws_vpc_security_group_ingress_rule.aurora_from_avisos,
    aws_vpc_security_group_egress_rule.avisos_to_endpoints
  ]
}
