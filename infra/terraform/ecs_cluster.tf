resource "aws_ecs_cluster" "lms" {
  name = "lms-global08-contenedores-${var.environment}"

  setting {
    name  = "containerInsights"
    value = "enabled"
  }

  tags = {
    Name = "lms-global08-contenedores-${var.environment}"
  }
}

resource "aws_ecs_cluster_capacity_providers" "lms" {
  cluster_name       = aws_ecs_cluster.lms.name
  capacity_providers = ["FARGATE"]

  default_capacity_provider_strategy {
    capacity_provider = "FARGATE"
    weight            = 1
  }
}
