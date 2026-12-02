variable "aws_region" {
  description = "Región de AWS aprobada para el proyecto."
  type        = string
  default     = "us-east-2"

  validation {
    condition     = var.aws_region == "us-east-2"
    error_message = "La región aprobada para este proyecto es us-east-2."
  }
}

variable "environment" {
  description = "Entorno al que pertenecen los recursos del proyecto."
  type        = string
  default     = "desarrollo"

  validation {
    condition     = contains(["desarrollo", "pruebas", "produccion"], var.environment)
    error_message = "El entorno debe ser desarrollo, pruebas o produccion."
  }
}
