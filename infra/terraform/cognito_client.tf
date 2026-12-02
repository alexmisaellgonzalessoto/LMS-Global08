resource "aws_cognito_user_pool_client" "frontend" {
  name         = "lms-global08-cliente-web-${var.environment}"
  user_pool_id = aws_cognito_user_pool.lms.id

  generate_secret               = false
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true

  read_attributes = [
    "email",
    "email_verified",
    "custom:institucion_id"
  ]

  write_attributes = ["email"]

  explicit_auth_flows = [
    "ALLOW_USER_SRP_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH"
  ]

  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 1

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
}
