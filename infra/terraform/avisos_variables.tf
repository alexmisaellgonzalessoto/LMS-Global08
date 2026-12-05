variable "avisos_db_secret_arn" {
  description = "ARN completo del secreto con las credenciales del usuario de aplicacion para avisos."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:secretsmanager:us-east-2:[0-9]{12}:secret:[a-zA-Z0-9/_+=.@-]{1,256}-[a-zA-Z0-9]{6}$", var.avisos_db_secret_arn))
    error_message = "Indique el ARN completo de un secreto de aplicacion en us-east-2."
  }
}

variable "avisos_db_ca_cert" {
  description = "Certificado CA publico en formato PEM para verificar la conexion TLS con Aurora."
  type        = string

  validation {
    condition = (
      strcontains(var.avisos_db_ca_cert, "-----BEGIN CERTIFICATE-----") &&
      strcontains(var.avisos_db_ca_cert, "-----END CERTIFICATE-----") &&
      length(var.avisos_db_ca_cert) <= 3000
    )
    error_message = "Indique un certificado CA publico PEM de hasta 3000 caracteres."
  }
}
