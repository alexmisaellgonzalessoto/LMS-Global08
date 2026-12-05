resource "aws_security_group" "lambda_avisos" {
  name        = "lms-global08-lambda-avisos-${var.environment}"
  description = "Acceso privado de los avisos a Aurora y a los endpoints de AWS."
  vpc_id      = aws_vpc.lms_vpc.id

  tags = {
    Name     = "lms-global08-lambda-avisos-${var.environment}"
    Servicio = "avisos"
  }
}

resource "aws_vpc_security_group_egress_rule" "avisos_to_aurora" {
  security_group_id            = aws_security_group.lambda_avisos.id
  referenced_security_group_id = aws_security_group.aurora.id
  description                  = "PostgreSQL desde los avisos hacia Aurora."
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "aurora_from_avisos" {
  security_group_id            = aws_security_group.aurora.id
  referenced_security_group_id = aws_security_group.lambda_avisos.id
  description                  = "PostgreSQL desde la Lambda de avisos."
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "avisos_to_endpoints" {
  security_group_id            = aws_security_group.lambda_avisos.id
  referenced_security_group_id = aws_security_group.application_endpoints.id
  description                  = "HTTPS desde los avisos hacia los endpoints privados de AWS."
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
}
