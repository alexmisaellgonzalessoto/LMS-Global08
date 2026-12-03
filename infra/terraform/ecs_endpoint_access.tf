resource "aws_vpc_security_group_egress_rule" "ecs_to_application_endpoints" {
  security_group_id            = aws_security_group.ecs_tasks.id
  referenced_security_group_id = aws_security_group.application_endpoints.id
  description                  = "HTTPS desde las tareas ECS hacia los endpoints privados."
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
}
