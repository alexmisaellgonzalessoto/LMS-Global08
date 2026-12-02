resource "aws_route_table" "data" {
  vpc_id = aws_vpc.lms_vpc.id

  tags = {
    Name = "lms-global08-rutas-datos-${var.environment}"
  }
}

resource "aws_route_table_association" "data_az1" {
  subnet_id      = aws_subnet.data_az1.id
  route_table_id = aws_route_table.data.id
}

resource "aws_route_table_association" "data_az2" {
  subnet_id      = aws_subnet.data_az2.id
  route_table_id = aws_route_table.data.id
}
