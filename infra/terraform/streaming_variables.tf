variable "streaming_flujos_permitidos" {
  description = "ARN exactos de los flujos de clases autorizados para la reproduccion HLS."
  type        = set(string)
  default     = []
  nullable    = false

  validation {
    condition = alltrue([
      for arn in var.streaming_flujos_permitidos :
      can(regex("^arn:aws:kinesisvideo:us-east-2:[0-9]{12}:stream/[a-zA-Z0-9_.-]{1,256}/[0-9]+$", arn))
    ])
    error_message = "Indique ARN completos de flujos Kinesis Video en us-east-2, sin comodines."
  }
}
