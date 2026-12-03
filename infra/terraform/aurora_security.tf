resource "aws_security_group" "aurora" {
  name        = "lms-global08-aurora-${var.environment}"
  description = "Acceso PostgreSQL desde las tareas ECS de la aplicacion."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-aurora-${var.environment}"
  }
}

resource "aws_vpc_security_group_ingress_rule" "aurora_postgresql" {
  security_group_id            = aws_security_group.aurora.id
  referenced_security_group_id = aws_security_group.ecs_tasks.id
  description                  = "PostgreSQL desde las tareas ECS."
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
