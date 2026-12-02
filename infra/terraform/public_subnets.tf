resource "aws_subnet" "public_az1" {
  vpc_id                  = aws_vpc.lms_vpc.id
  cidr_block              = "10.0.1.0/24"
  availability_zone       = local.availability_zones[0]
  map_public_ip_on_launch = false

  tags = {
    Name = "lms-global08-publica-az1-${var.environment}"
  }
}

resource "aws_subnet" "public_az2" {
  vpc_id                  = aws_vpc.lms_vpc.id
  cidr_block              = "10.0.2.0/24"
  availability_zone       = local.availability_zones[1]
  map_public_ip_on_launch = false

  tags = {
    Name = "lms-global08-publica-az2-${var.environment}"
  }
}
