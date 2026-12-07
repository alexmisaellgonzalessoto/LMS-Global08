resource "aws_ecs_service" "microservicios" {
  for_each = aws_ecs_task_definition.microservicios

  name                               = "lms-global08-${each.key}-${var.environment}"
  cluster                            = aws_ecs_cluster.lms.id
  task_definition                    = each.value.arn
  desired_count                      = 2
  platform_version                   = "1.4.0"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200
  health_check_grace_period_seconds  = 60
  availability_zone_rebalancing      = "ENABLED"
  enable_ecs_managed_tags            = true
  propagate_tags                     = "SERVICE"

  capacity_provider_strategy {
    capacity_provider = "FARGATE"
    weight            = 1
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets = [
      aws_subnet.application_az1.id,
      aws_subnet.application_az2.id
    ]

    security_groups  = [aws_security_group.ecs_tasks.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.microservicios[each.key].arn
    container_name   = each.key
    container_port   = 3000
  }

  tags = {
    Name     = "lms-global08-servicio-${each.key}-${var.environment}"
    Servicio = each.key
  }

  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [
    aws_ecs_cluster_capacity_providers.lms,
    aws_lb_listener_rule.microservicios,
    aws_vpc_security_group_ingress_rule.ecs_from_load_balancer,
    aws_vpc_security_group_egress_rule.load_balancer_to_ecs,
    aws_vpc_security_group_egress_rule.ecs_to_application_endpoints,
    aws_vpc_security_group_egress_rule.ecs_to_s3,
    aws_vpc_security_group_egress_rule.ecs_https_public_services,
    aws_route.application_nat,
    aws_vpc_endpoint.ecr,
    aws_vpc_endpoint.s3,
    aws_vpc_endpoint.cloudwatch
  ]
}
