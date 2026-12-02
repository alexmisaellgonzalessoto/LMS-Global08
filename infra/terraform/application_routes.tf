resource "aws_route_table" "application_az1" {
  vpc_id = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-rutas-aplicacion-az1-${var.environment}"
  }
}

resource "aws_route_table" "application_az2" {
  vpc_id = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-rutas-aplicacion-az2-${var.environment}"
  }
}

resource "aws_route_table_association" "application_az1" {
  subnet_id      = aws_subnet.application_az1.id
  route_table_id = aws_route_table.application_az1.id
}

resource "aws_route_table_association" "application_az2" {
  subnet_id      = aws_subnet.application_az2.id
  route_table_id = aws_route_table.application_az2.id
}
