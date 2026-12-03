resource "aws_vpc_security_group_egress_rule" "ecs_to_s3" {
  security_group_id = aws_security_group.ecs_tasks.id
  prefix_list_id    = aws_vpc_endpoint.s3.prefix_list_id
  description       = "HTTPS desde las tareas ECS hacia S3 mediante el endpoint Gateway."
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
