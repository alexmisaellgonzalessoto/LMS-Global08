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
