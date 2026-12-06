locals {
  paquete_procesador_archivos       = "${path.module}/../../backend/dist/lambda/archivos.zip"
  nombre_lambda_procesador_archivos = "lms-global08-procesador-archivos-${var.environment}"
  arn_lambda_procesador_archivos    = "arn:aws:lambda:${var.aws_region}:${split(":", aws_cloudwatch_event_bus.lms.arn)[4]}:function:${local.nombre_lambda_procesador_archivos}"
  entorno_procesador_archivos = {
    AWS_ACCOUNT_ID       = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
    DB_HOST              = aws_rds_cluster.aurora.endpoint
    DB_PORT              = tostring(aws_rds_cluster.aurora.port)
    DB_NAME              = aws_rds_cluster.aurora.database_name
    DB_SECRET_ARN        = var.avisos_db_secret_arn
    DB_CA_CERT           = var.avisos_db_ca_cert
    S3_MATERIALES_BUCKET = aws_s3_bucket.materiales.id
    DB_POOL_MAX          = "1"
    SERVICIO             = "procesador_archivos"
  }
}

resource "aws_cloudwatch_log_group" "procesador_archivos" {
  name              = "/lms-global08/${var.environment}/procesador_archivos"
  retention_in_days = 30
}

resource "aws_lambda_function" "procesador_archivos" {
  function_name    = local.nombre_lambda_procesador_archivos
  description      = "Confirma materiales y adjuntos cargados en S3."
  role             = aws_iam_role.procesador_archivos.arn
  runtime          = "nodejs22.x"
  handler          = "index.atenderEvento"
  architectures    = ["x86_64"]
  memory_size      = 256
  timeout          = 300
  filename         = local.paquete_procesador_archivos
  source_code_hash = fileexists(local.paquete_procesador_archivos) ? filebase64sha256(local.paquete_procesador_archivos) : null

  vpc_config {
    subnet_ids         = [aws_subnet.application_az1.id, aws_subnet.application_az2.id]
    security_group_ids = [aws_security_group.lambda_avisos.id]
  }

  environment {
    variables = local.entorno_procesador_archivos
  }

  logging_config {
    log_format            = "JSON"
    log_group             = aws_cloudwatch_log_group.procesador_archivos.name
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  lifecycle {
    precondition {
      condition     = fileexists(local.paquete_procesador_archivos)
      error_message = "Ejecute npm run empaquetar:lambdas en backend antes de desplegar el procesador de archivos."
    }
    precondition {
      condition     = split(":", var.avisos_db_secret_arn)[4] == split(":", aws_cloudwatch_event_bus.lms.arn)[4]
      error_message = "El secreto del procesador de archivos debe pertenecer a la cuenta del proyecto."
    }
    precondition {
      condition     = var.avisos_db_secret_arn != try(aws_rds_cluster.aurora.master_user_secret[0].secret_arn, null)
      error_message = "El procesador de archivos debe usar un secreto de aplicacion, no el secreto administrador de Aurora."
    }
    precondition {
      condition     = length(base64encode(jsonencode(local.entorno_procesador_archivos))) <= 5460
      error_message = "La configuracion del procesador de archivos supera el limite de 4 KB de variables de Lambda."
    }
  }

  depends_on = [
    aws_iam_role_policy.procesador_archivos,
    aws_vpc_security_group_egress_rule.procesador_archivos_to_s3,
    aws_vpc_security_group_egress_rule.avisos_to_aurora,
    aws_vpc_security_group_ingress_rule.aurora_from_avisos,
    aws_vpc_security_group_egress_rule.avisos_to_endpoints
  ]
}
