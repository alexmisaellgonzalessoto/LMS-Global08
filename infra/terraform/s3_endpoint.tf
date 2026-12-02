resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.lms_vpc.id
  service_name      = "com.amazonaws.${var.aws_region}.s3"
  vpc_endpoint_type = "Gateway"

  route_table_ids = [
    aws_route_table.application_az1.id,
    aws_route_table.application_az2.id,
    aws_route_table.data.id
  ]

  tags = {
    Name = "lms-global08-endpoint-s3-${var.environment}"
  }
}
