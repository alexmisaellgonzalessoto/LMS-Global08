resource "aws_ecr_repository" "microservicios" {
  for_each = aws_lb_target_group.microservicios

  name                 = "lms-global08/${var.environment}/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = false

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }

  tags = {
    Name     = "lms-global08-imagenes-${each.key}-${var.environment}"
    Servicio = each.key
  }
}
