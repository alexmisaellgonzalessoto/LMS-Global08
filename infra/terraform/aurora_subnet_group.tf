resource "aws_db_subnet_group" "aurora" {
  name        = "lms-global08-aurora-subredes-${var.environment}"
  description = "Subredes privadas de datos para Aurora PostgreSQL en dos zonas."

  subnet_ids = [
    aws_subnet.data_az1.id,
    aws_subnet.data_az2.id
  ]

  tags = {
    Name = "lms-global08-aurora-subredes-${var.environment}"
  }
}
