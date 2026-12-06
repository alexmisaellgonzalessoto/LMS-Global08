resource "aws_apigatewayv2_api" "lms" {
  name          = "lms-global08-api-${var.environment}"
  protocol_type = "HTTP"

  dynamic "cors_configuration" {
    for_each = length(var.frontend_origenes_permitidos) > 0 ? [true] : []

    content {
      allow_origins     = sort(tolist(var.frontend_origenes_permitidos))
      allow_methods     = ["GET", "POST", "PUT", "PATCH", "OPTIONS"]
      allow_headers     = ["authorization", "content-type"]
      allow_credentials = false
      max_age           = 300
    }
  }

  tags = {
    Name = "lms-global08-api-${var.environment}"
  }
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.lms.id
  name             = "lms-global08-validador-jwt-${var.environment}"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    audience = [aws_cognito_user_pool_client.frontend.id]
    issuer   = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.lms.id}"
  }
}
