resource "aws_vpc_endpoint" "cloudwatch" {
  for_each = {
    registros = "logs"
    metricas  = "monitoring"
  }

  vpc_id              = aws_vpc.lms_vpc.id
  service_name        = "com.amazonaws.${var.aws_region}.${each.value}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true

  subnet_ids = [
    aws_subnet.application_az1.id,
    aws_subnet.application_az2.id
  ]

  security_group_ids = [aws_security_group.application_endpoints.id]

  tags = {
    Name = "lms-global08-cloudwatch-${each.key}-${var.environment}"
  }
}
