resource "aws_vpc_endpoint" "backup" {
  vpc_id              = aws_vpc.lms_vpc.id
  service_name        = "com.amazonaws.${var.aws_region}.backup"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true

  subnet_ids = [
    aws_subnet.data_az1.id,
    aws_subnet.data_az2.id
  ]

  security_group_ids = [aws_security_group.data_endpoints.id]

  tags = {
    Name = "lms-global08-endpoint-respaldos-${var.environment}"
  }
}
