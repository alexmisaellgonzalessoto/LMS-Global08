resource "aws_iam_role" "microservicios" {
  for_each = aws_ecr_repository.microservicios

  name = "lms-global08-aplicacion-${each.key}-${var.environment}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "ecs-tasks.amazonaws.com"
      }
      Action = "sts:AssumeRole"
    }]
  })

  tags = {
    Name     = "lms-global08-aplicacion-${each.key}-${var.environment}"
    Servicio = each.key
  }
}
