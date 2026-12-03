variable "imagenes_microservicios" {
  description = "Resumen SHA-256 de la imagen publicada en ECR para cada microservicio."
  type        = map(string)

  validation {
    condition = toset(keys(var.imagenes_microservicios)) == toset([
      "usuarios", "academico", "tareas", "evaluaciones",
      "archivos", "streaming", "notificaciones"
    ])
    error_message = "Indica una imagen para cada uno de los siete microservicios."
  }

  validation {
    condition = alltrue([
      for imagen in values(var.imagenes_microservicios) :
      can(regex("^sha256:[0-9a-f]{64}$", imagen))
    ])
    error_message = "Cada imagen debe indicar su resumen real con el formato sha256 seguido de dos puntos y 64 caracteres hexadecimales."
  }
}
