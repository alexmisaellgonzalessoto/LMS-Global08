variable "archivos_alarmas_temas_sns" {
  description = "Temas SNS para avisos operativos de archivos; se configuraran antes del despliegue."
  type        = list(string)
  default     = []

  validation {
    condition = length(var.archivos_alarmas_temas_sns) <= 5 && alltrue([
      for arn in var.archivos_alarmas_temas_sns :
      can(regex("^arn:aws:sns:us-east-2:[0-9]{12}:[A-Za-z0-9_-]{1,256}$", arn))
    ])
    error_message = "Use como maximo cinco ARN de temas SNS estandar de us-east-2."
  }
}
