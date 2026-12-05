resource "aws_vpc_endpoint" "eventbridge" {
  vpc_id              = aws_vpc.lms_vpc.id
  service_name        = "com.amazonaws.${var.aws_region}.events"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true

  subnet_ids = [
    aws_subnet.application_az1.id,
    aws_subnet.application_az2.id
  ]

  security_group_ids = [aws_security_group.application_endpoints.id]

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = ["events:PutEvents"]
      Resource  = aws_cloudwatch_event_bus.lms.arn
      Condition = {
        StringEquals = {
          "aws:PrincipalAccount" = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
        }
        Bool = {
          "aws:SecureTransport" = "true"
        }
      }
    }]
  })

  tags = {
    Name = "lms-global08-endpoint-eventos-${var.environment}"
  }
}
