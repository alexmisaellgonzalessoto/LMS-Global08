resource "aws_security_group" "vpc_link" {
  name        = "lms-global08-vpc-link-${var.environment}"
  description = "Grupo de seguridad de la conexion privada de API Gateway."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-vpc-link-${var.environment}"
  }
}

resource "aws_apigatewayv2_vpc_link" "lms" {
  name               = "lms-global08-vpc-link-${var.environment}"
  security_group_ids = [aws_security_group.vpc_link.id]

  subnet_ids = [
    aws_subnet.application_az1.id,
    aws_subnet.application_az2.id
  ]

  tags = {
    Name = "lms-global08-vpc-link-${var.environment}"
  }
}
