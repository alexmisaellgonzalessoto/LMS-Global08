variable "frontend_origenes_permitidos" {
  description = "Origenes exactos de la interfaz web que se aprobaran antes del despliegue."
  type        = set(string)
  default     = []
  nullable    = false

  validation {
    condition = alltrue([
      for origen in var.frontend_origenes_permitidos :
      can(regex("^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}(:443)?$", origen)) || (
        var.environment == "desarrollo" &&
        can(regex("^http://(localhost|127\\.0\\.0\\.1):[1-9][0-9]{0,4}$", origen)) &&
        try(tonumber(element(split(":", origen), 2)) <= 65535, false)
      )
    ])
    error_message = "Use origenes HTTPS sin rutas ni comodines; localhost con puerto valido solo se permite en desarrollo."
  }
}

variable "frontend_cognito_dominio" {
  description = "Prefijo del dominio de acceso de Cognito que se aprobara antes del despliegue."
  type        = string
  default     = null

  validation {
    condition = var.frontend_cognito_dominio == null ? true : (
      can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", var.frontend_cognito_dominio)) &&
      !can(regex("aws|amazon|cognito", var.frontend_cognito_dominio)) &&
      length(var.frontend_origenes_permitidos) > 0
    )
    error_message = "Use un prefijo de hasta 63 letras minusculas, numeros o guiones, sin palabras reservadas, y configure al menos un origen web aprobado."
  }
}
