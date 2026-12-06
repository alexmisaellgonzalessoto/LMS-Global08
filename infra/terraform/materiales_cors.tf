variable "materiales_origenes_permitidos" {
  description = "Origenes HTTPS del frontend aprobados para las cargas y descargas de materiales."
  type        = set(string)
  default     = []

  validation {
    condition = length(var.materiales_origenes_permitidos) <= 10 && alltrue([
      for origen in var.materiales_origenes_permitidos :
      can(regex("^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)*$", origen)) &&
      length(origen) <= 261
    ])
    error_message = "Indique hasta diez origenes HTTPS exactos, sin rutas, puertos ni comodines."
  }
}

resource "aws_s3_bucket_cors_configuration" "materiales" {
  count = length(var.materiales_origenes_permitidos) > 0 ? 1 : 0

  bucket = aws_s3_bucket.materiales.id

  cors_rule {
    allowed_origins = sort(tolist(var.materiales_origenes_permitidos))
    allowed_methods = ["GET", "PUT", "HEAD"]
    allowed_headers = ["content-type", "content-length", "if-none-match", "x-amz-*"]
    expose_headers  = ["ETag"]
    max_age_seconds = 300
  }
}
