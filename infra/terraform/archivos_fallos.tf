resource "aws_sqs_queue" "archivos_fallidos" {
  name                      = "lms-global08-archivos-fallidos-${var.environment}"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

resource "aws_iam_role_policy" "archivos_fallidos" {
  name = "lms-global08-registro-archivos-fallidos-${var.environment}"
  role = aws_iam_role.procesador_archivos.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["sqs:SendMessage"]
      Resource = aws_sqs_queue.archivos_fallidos.arn
    }]
  })
}

resource "aws_lambda_function_event_invoke_config" "procesador_archivos" {
  function_name                = aws_lambda_function.procesador_archivos.function_name
  maximum_event_age_in_seconds = 21600
  maximum_retry_attempts       = 2

  destination_config {
    on_failure {
      destination = aws_sqs_queue.archivos_fallidos.arn
    }
  }

  depends_on = [aws_iam_role_policy.archivos_fallidos]
}
