resource "aws_vpc_security_group_egress_rule" "ecs_https_public_services" {
  security_group_id = aws_security_group.ecs_tasks.id
  description       = "HTTPS saliente mediante NAT para Cognito y los servicios publicos regionales."
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
