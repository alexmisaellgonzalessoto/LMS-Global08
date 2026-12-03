resource "aws_security_group" "ecs_tasks" {
  name        = "lms-global08-tareas-ecs-${var.environment}"
  description = "Acceso a los microservicios desde el balanceador privado."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-tareas-ecs-${var.environment}"
  }
}

resource "aws_vpc_security_group_ingress_rule" "ecs_from_load_balancer" {
  security_group_id            = aws_security_group.ecs_tasks.id
  referenced_security_group_id = aws_security_group.load_balancer.id
  description                  = "HTTP desde el balanceador hacia los microservicios."
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}

resource "aws_vpc_security_group_egress_rule" "load_balancer_to_ecs" {
  security_group_id            = aws_security_group.load_balancer.id
  referenced_security_group_id = aws_security_group.ecs_tasks.id
  description                  = "HTTP hacia los microservicios y sus comprobaciones de salud."
  ip_protocol                  = "tcp"
  from_port                    = 3000
  to_port                      = 3000
}
