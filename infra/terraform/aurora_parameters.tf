resource "aws_rds_cluster_parameter_group" "aurora" {
  name        = "lms-global08-aurora-parametros-${var.environment}"
  family      = "aurora-postgresql17"
  description = "Parametros de seguridad para Aurora PostgreSQL."

  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }

  tags = {
    Name = "lms-global08-aurora-parametros-${var.environment}"
  }
}
