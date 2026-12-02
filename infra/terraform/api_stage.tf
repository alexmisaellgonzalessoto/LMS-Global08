resource "aws_cloudwatch_log_group" "api" {
  name              = "/lms-global08/api/${var.environment}"
  retention_in_days = 30

  tags = {
    Name = "lms-global08-registros-api-${var.environment}"
  }
}

resource "aws_apigatewayv2_stage" "lms" {
  api_id      = aws_apigatewayv2_api.lms.id
  name        = var.environment
  auto_deploy = true

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.api.arn
    format = jsonencode({
      solicitud_id  = "$context.requestId"
      fecha         = "$context.requestTime"
      metodo        = "$context.httpMethod"
      ruta          = "$context.routeKey"
      estado        = "$context.status"
      bytes         = "$context.responseLength"
      latencia_ms   = "$context.responseLatency"
      error_gateway = "$context.error.responseType"
    })
  }

  default_route_settings {
    detailed_metrics_enabled = true
    throttling_burst_limit   = 100
    throttling_rate_limit    = 50
  }

  tags = {
    Name = "lms-global08-etapa-api-${var.environment}"
  }
}
