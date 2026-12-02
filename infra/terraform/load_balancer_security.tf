resource "aws_security_group" "load_balancer" {
  name        = "lms-global08-balanceador-${var.environment}"
  description = "Acceso al balanceador privado desde VPC Link."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-balanceador-${var.environment}"
  }
}

resource "aws_vpc_security_group_ingress_rule" "load_balancer_http" {
  security_group_id            = aws_security_group.load_balancer.id
  referenced_security_group_id = aws_security_group.vpc_link.id
  description                  = "HTTP desde VPC Link hacia el balanceador."
  ip_protocol                  = "tcp"
  from_port                    = 80
  to_port                      = 80
}

resource "aws_vpc_security_group_egress_rule" "vpc_link_http" {
  security_group_id            = aws_security_group.vpc_link.id
  referenced_security_group_id = aws_security_group.load_balancer.id
  description                  = "HTTP desde VPC Link hacia el balanceador."
  ip_protocol                  = "tcp"
  from_port                    = 80
  to_port                      = 80
}
