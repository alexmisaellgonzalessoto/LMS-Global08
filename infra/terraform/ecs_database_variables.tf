variable "microservicios_db_secret_arns" {
  description = "ARN del secreto de credenciales de aplicacion para cada microservicio."
  type        = map(string)
  nullable    = false

  validation {
    condition = toset(keys(var.microservicios_db_secret_arns)) == toset([
      "usuarios", "academico", "tareas", "evaluaciones",
      "archivos", "streaming", "notificaciones"
    ])
    error_message = "Indique un secreto de aplicacion para cada uno de los siete microservicios."
  }

  validation {
    condition = alltrue([
      for arn in values(var.microservicios_db_secret_arns) :
      can(regex("^arn:aws:secretsmanager:us-east-2:[0-9]{12}:secret:[a-zA-Z0-9/_+=.@-]{1,256}-[a-zA-Z0-9]{6}$", arn))
    ])
    error_message = "Los secretos deben tener ARN completo de Secrets Manager en us-east-2."
  }
}

variable "microservicios_db_ca_cert" {
  description = "Certificado CA publico PEM para verificar la conexion TLS de los microservicios con Aurora."
  type        = string
  nullable    = false

  validation {
    condition = (
      strcontains(var.microservicios_db_ca_cert, "-----BEGIN CERTIFICATE-----") &&
      strcontains(var.microservicios_db_ca_cert, "-----END CERTIFICATE-----") &&
      length(var.microservicios_db_ca_cert) <= 16384
    )
    error_message = "Indique el certificado CA publico PEM de Aurora de hasta 16384 caracteres."
  }
}
