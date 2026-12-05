variable "notificaciones_habilitadas" {
  description = "Activa los envios periodicos de notificaciones despues de revisar el despliegue."
  type        = bool
  default     = false
}

variable "instituciones_notificaciones" {
  description = "Instituciones y temas SNS autorizados para el envio de notificaciones."
  type = map(object({
    institucion_id = string
    temas_sns      = set(string)
  }))
  default = {}

  validation {
    condition = alltrue([
      for etiqueta, configuracion in var.instituciones_notificaciones :
      can(regex("^[a-z][a-z0-9-]{0,19}$", etiqueta)) &&
      can(regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", configuracion.institucion_id)) &&
      length(configuracion.temas_sns) >= 1 &&
      length(configuracion.temas_sns) <= 10 &&
      alltrue([
        for arn in configuracion.temas_sns :
        can(regex("^arn:aws:sns:us-east-2:[0-9]{12}:[a-zA-Z0-9_-]{1,256}$", arn))
      ])
    ])
    error_message = "Use etiquetas de hasta 20 caracteres, UUID validos y entre uno y diez ARN de temas SNS en us-east-2."
  }

  validation {
    condition = length(distinct([
      for configuracion in values(var.instituciones_notificaciones) : lower(configuracion.institucion_id)
    ])) == length(var.instituciones_notificaciones)
    error_message = "Cada institucion debe aparecer una sola vez en las notificaciones."
  }

  validation {
    condition = length(distinct(flatten([
      for configuracion in values(var.instituciones_notificaciones) : tolist(configuracion.temas_sns)
      ]))) == length(flatten([
      for configuracion in values(var.instituciones_notificaciones) : tolist(configuracion.temas_sns)
    ]))
    error_message = "Un tema SNS no puede compartirse entre instituciones."
  }
}
