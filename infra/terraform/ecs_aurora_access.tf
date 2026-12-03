resource "aws_vpc_security_group_egress_rule" "ecs_to_aurora" {
  security_group_id            = aws_security_group.ecs_tasks.id
  referenced_security_group_id = aws_security_group.aurora.id
  description                  = "PostgreSQL desde las tareas ECS hacia Aurora."
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
