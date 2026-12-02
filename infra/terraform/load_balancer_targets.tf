resource "aws_lb_target_group" "microservicios" {
  for_each = {
    usuarios       = "usr"
    academico      = "acd"
    tareas         = "tar"
    evaluaciones   = "eva"
    archivos       = "arc"
    streaming      = "str"
    notificaciones = "not"
  }

  name                 = "lms08-${each.value}-${var.environment}"
  port                 = 3000
  protocol             = "HTTP"
  target_type          = "ip"
  vpc_id               = aws_vpc.lms_vpc.id
  deregistration_delay = 30

  health_check {
    enabled             = true
    path                = "/salud"
    protocol            = "HTTP"
    matcher             = "200"
    interval            = 30
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  tags = {
    Name     = "lms-global08-destinos-${each.key}-${var.environment}"
    Servicio = each.key
  }
}
