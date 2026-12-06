locals {
  frontend_acceso_habilitado = var.frontend_cognito_dominio != null
}

resource "aws_cognito_user_pool_domain" "frontend" {
  count = local.frontend_acceso_habilitado ? 1 : 0

  domain       = var.frontend_cognito_dominio
  user_pool_id = aws_cognito_user_pool.lms.id
}

output "frontend_configuracion" {
  description = "Configuracion publica de conexion de la interfaz web."
  value = {
    api_base     = "${aws_apigatewayv2_api.lms.api_endpoint}/${aws_apigatewayv2_stage.lms.name}"
    region       = var.aws_region
    cliente_id   = aws_cognito_user_pool_client.frontend.id
    pool_id      = aws_cognito_user_pool.lms.id
    acceso_base  = local.frontend_acceso_habilitado ? "https://${aws_cognito_user_pool_domain.frontend[0].domain}.auth.${var.aws_region}.amazoncognito.com" : null
    retorno_ruta = "/acceso/retorno"
    permisos     = ["openid", "email", "aws.cognito.signin.user.admin"]
  }
}
