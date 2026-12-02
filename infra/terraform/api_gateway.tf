resource "aws_apigatewayv2_api" "lms" {
  name          = "lms-global08-api-${var.environment}"
  protocol_type = "HTTP"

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
