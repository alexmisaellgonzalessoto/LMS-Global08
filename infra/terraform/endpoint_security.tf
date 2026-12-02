resource "aws_security_group" "application_endpoints" {
  name        = "lms-global08-endpoints-aplicacion-${var.environment}"
  description = "Acceso HTTPS desde las subredes privadas de aplicacion."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-endpoints-aplicacion-${var.environment}"
  }
}

resource "aws_vpc_security_group_ingress_rule" "application_endpoints_https" {
  for_each = {
    az1 = aws_subnet.application_az1.cidr_block
    az2 = aws_subnet.application_az2.cidr_block
  }

  security_group_id = aws_security_group.application_endpoints.id
  description       = "HTTPS desde la subred de aplicacion ${each.key}."
  cidr_ipv4         = each.value
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}
