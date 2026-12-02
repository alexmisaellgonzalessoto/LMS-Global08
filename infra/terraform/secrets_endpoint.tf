resource "aws_vpc_endpoint" "secrets_manager" {
  vpc_id              = aws_vpc.lms_vpc.id
  service_name        = "com.amazonaws.${var.aws_region}.secretsmanager"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true

  subnet_ids = [
    aws_subnet.application_az1.id,
    aws_subnet.application_az2.id
  ]

  security_group_ids = [
    aws_security_group.application_endpoints.id,
    aws_security_group.data_endpoints.id
  ]

  tags = {
    Name = "lms-global08-endpoint-secretos-${var.environment}"
  }
}
