locals {
  paquete_avisos       = "${path.module}/../../backend/dist/lambda/avisos_tareas.zip"
  nombre_lambda_avisos = "lms-global08-avisos-${var.environment}"
  arn_lambda_avisos    = "arn:aws:lambda:${var.aws_region}:${split(":", aws_cloudwatch_event_bus.lms.arn)[4]}:function:${local.nombre_lambda_avisos}"
  entorno_avisos = {
    AWS_ACCOUNT_ID = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
    DB_HOST        = aws_rds_cluster.aurora.endpoint
    DB_PORT        = tostring(aws_rds_cluster.aurora.port)
    DB_NAME        = aws_rds_cluster.aurora.database_name
    DB_SECRET_ARN  = var.avisos_db_secret_arn
    DB_CA_CERT     = var.avisos_db_ca_cert
    DB_POOL_MAX    = "1"
    SERVICIO       = "avisos"
  }
}

resource "aws_cloudwatch_log_group" "avisos" {
  name              = "/lms-global08/${var.environment}/avisos"
  retention_in_days = 30
}

resource "aws_lambda_function" "avisos" {
  function_name    = local.nombre_lambda_avisos
  description      = "Genera avisos institucionales de tareas publicadas."
  role             = aws_iam_role.avisos.arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 256
  timeout          = 30
  filename         = local.paquete_avisos
  source_code_hash = fileexists(local.paquete_avisos) ? filebase64sha256(local.paquete_avisos) : null

  vpc_config {
    subnet_ids         = [aws_subnet.application_az1.id, aws_subnet.application_az2.id]
    security_group_ids = [aws_security_group.lambda_avisos.id]
  }

  environment {
    variables = local.entorno_avisos
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.avisos.name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.paquete_avisos)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar los avisos."
    }
    precondition {
      condition     = split(":", var.avisos_db_secret_arn)[4] == split(":", aws_cloudwatch_event_bus.lms.arn)[4]
      error_message = "El secreto de avisos debe pertenecer a la cuenta del proyecto."
    }
    precondition {
      condition     = var.avisos_db_secret_arn != try(aws_rds_cluster.aurora.master_user_secret[0].secret_arn, null)
      error_message = "Los avisos deben usar un secreto de aplicacion, no el secreto administrador de Aurora."
    }
    precondition {
      condition     = length(base64encode(jsonencode(local.entorno_avisos))) <= 5460
      error_message = "La configuracion de avisos supera el limite de 4 KB de variables de Lambda."
    }
  }

  depends_on = [
    aws_iam_role_policy.avisos,
    aws_vpc_security_group_egress_rule.avisos_to_aurora,
    aws_vpc_security_group_ingress_rule.aurora_from_avisos,
    aws_vpc_security_group_egress_rule.avisos_to_endpoints
  ]
}
