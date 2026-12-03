resource "aws_cloudwatch_log_group" "microservicios" {
  for_each = aws_ecr_repository.microservicios

  name              = "/lms-global08/${var.environment}/${each.key}"
  retention_in_days = 30

  tags = {
    Name     = "lms-global08-registros-${each.key}-${var.environment}"
    Servicio = each.key
  }
}
