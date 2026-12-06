variable "materiales_bucket_nombre" {
  description = "Nombre del bucket privado de materiales y entregas que se aprobara antes del despliegue."
  type        = string

  validation {
    condition = (
      can(regex("^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$", var.materiales_bucket_nombre)) &&
      var.materiales_bucket_nombre != "lms-terraform-state-grupo8" &&
      !startswith(var.materiales_bucket_nombre, "xn--") &&
      !startswith(var.materiales_bucket_nombre, "sthree-") &&
      !startswith(var.materiales_bucket_nombre, "amzn-s3-demo-") &&
      !endswith(var.materiales_bucket_nombre, "-s3alias") &&
      !endswith(var.materiales_bucket_nombre, "--ol-s3") &&
      !endswith(var.materiales_bucket_nombre, "--x-s3") &&
      !endswith(var.materiales_bucket_nombre, "--table-s3")
    )
    error_message = "Use entre 3 y 63 letras minusculas, numeros o guiones, sin nombres reservados ni el bucket de estado."
  }
}
