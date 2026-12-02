data "aws_rds_engine_version" "aurora" {
  engine                 = "aurora-postgresql"
  parameter_group_family = aws_rds_cluster_parameter_group.aurora.family
  latest                 = true
}

resource "aws_rds_cluster" "aurora" {
  cluster_identifier = "lms-global08-aurora-${var.environment}"
  engine             = "aurora-postgresql"
  engine_mode        = "provisioned"
  engine_version     = data.aws_rds_engine_version.aurora.version_actual
  database_name      = "lms"
  master_username    = "administrador"
  port               = 5432

  manage_master_user_password = true
  storage_encrypted           = true

  db_subnet_group_name            = aws_db_subnet_group.aurora.name
  db_cluster_parameter_group_name = aws_rds_cluster_parameter_group.aurora.name
  vpc_security_group_ids          = [aws_security_group.aurora.id]

  backup_retention_period   = 7
  copy_tags_to_snapshot     = true
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "lms-global08-aurora-final-${var.environment}"

  tags = {
    Name = "lms-global08-aurora-${var.environment}"
  }
}
