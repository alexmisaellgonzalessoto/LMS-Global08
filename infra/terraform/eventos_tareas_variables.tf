variable "eventos_tareas_habilitados" {
  description = "Activa el envio periodico de eventos pendientes despues de revisar el despliegue."
  type        = bool
  default     = false
}

variable "instituciones_eventos_tareas" {
  description = "Etiquetas y UUID de las instituciones que tendran una Lambda de envio de eventos de tareas."
  type        = map(string)
  default     = {}

  validation {
    condition = alltrue([
      for etiqueta, id in var.instituciones_eventos_tareas :
      can(regex("^[a-z][a-z0-9-]{0,19}$", etiqueta)) &&
      can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", id))
    ])
    error_message = "Use etiquetas de hasta 20 caracteres y UUID validos para las instituciones."
  }

  validation {
    condition     = length(distinct([for id in values(var.instituciones_eventos_tareas) : lower(id)])) == length(var.instituciones_eventos_tareas)
    error_message = "Cada institucion debe aparecer una sola vez en el envio de eventos de tareas."
  }
}
