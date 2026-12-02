resource "aws_rds_cluster_instance" "escritora" {
  identifier           = "lms-global08-aurora-escritora-${var.environment}"
  cluster_identifier   = aws_rds_cluster.aurora.id
  instance_class       = "db.t4g.medium"
  engine               = aws_rds_cluster.aurora.engine
  engine_version       = aws_rds_cluster.aurora.engine_version
  availability_zone    = local.availability_zones[0]
  db_subnet_group_name = aws_db_subnet_group.aurora.name
  publicly_accessible  = false
  promotion_tier       = 0

  tags = {
    Name = "lms-global08-aurora-escritora-${var.environment}"
  }
}

resource "aws_rds_cluster_instance" "lectora" {
  identifier           = "lms-global08-aurora-lectora-${var.environment}"
  cluster_identifier   = aws_rds_cluster.aurora.id
  instance_class       = "db.t4g.medium"
  engine               = aws_rds_cluster.aurora.engine
  engine_version       = aws_rds_cluster.aurora.engine_version
  availability_zone    = local.availability_zones[1]
  db_subnet_group_name = aws_db_subnet_group.aurora.name
  publicly_accessible  = false
  promotion_tier       = 1

  tags = {
    Name = "lms-global08-aurora-lectora-${var.environment}"
  }

  depends_on = [aws_rds_cluster_instance.escritora]
}
