variable "instituciones_recordatorios" {
  description = "Etiquetas y UUID de las instituciones que tendran una Lambda de recordatorios."
  type        = map(string)
  default     = {}

  validation {
    condition = alltrue([
      for etiqueta, id in var.instituciones_recordatorios :
      can(regex("^[a-z][a-z0-9-]{0,19}$", etiqueta)) &&
      can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", id))
    ])
    error_message = "Use etiquetas de hasta 20 caracteres y UUID validos para las instituciones."
  }

  validation {
    condition     = length(distinct([for id in values(var.instituciones_recordatorios) : lower(id)])) == length(var.instituciones_recordatorios)
    error_message = "Cada institucion debe aparecer una sola vez en los recordatorios."
  }
}

variable "recordatorios_habilitados" {
  description = "Activa la programacion periodica de recordatorios despues de revisar el despliegue."
  type        = bool
  default     = false
}
