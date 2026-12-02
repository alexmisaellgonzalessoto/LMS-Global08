resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.lms.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"

    fixed_response {
      content_type = "application/json"
      message_body = jsonencode({ mensaje = "Ruta no encontrada." })
      status_code  = "404"
    }
  }
}

resource "aws_lb_listener_rule" "microservicios" {
  for_each = {
    usuarios       = 10
    academico      = 20
    tareas         = 30
    evaluaciones   = 40
    archivos       = 50
    streaming      = 60
    notificaciones = 70
  }

  listener_arn = aws_lb_listener.http.arn
  priority     = each.value

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.microservicios[each.key].arn
  }

  condition {
    path_pattern {
      values = ["/api/${each.key}", "/api/${each.key}/*"]
    }
  }
}
