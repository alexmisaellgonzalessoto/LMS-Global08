locals {
  zonas_salida_aplicacion = {
    az1 = {
      subred_publica = aws_subnet.public_az1.id
      tabla_privada  = aws_route_table.application_az1.id
    }
    az2 = {
      subred_publica = aws_subnet.public_az2.id
      tabla_privada  = aws_route_table.application_az2.id
    }
  }
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.igw.id
}

resource "aws_eip" "nat" {
  for_each = local.zonas_salida_aplicacion

  domain = "vpc"

  tags = {
    Name = "lms-global08-ip-nat-${each.key}-${var.environment}"
  }
}

resource "aws_nat_gateway" "application" {
  for_each = local.zonas_salida_aplicacion

  allocation_id     = aws_eip.nat[each.key].id
  subnet_id         = each.value.subred_publica
  connectivity_type = "public"

  tags = {
    Name = "lms-global08-nat-${each.key}-${var.environment}"
  }

  depends_on = [
    aws_route.public_internet,
    aws_route_table_association.public_az1,
    aws_route_table_association.public_az2
  ]
}

resource "aws_route" "application_nat" {
  for_each = local.zonas_salida_aplicacion

  route_table_id         = each.value.tabla_privada
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.application[each.key].id
}
