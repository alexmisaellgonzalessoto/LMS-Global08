resource "aws_appautoscaling_target" "microservicios" {
  for_each = aws_ecs_service.microservicios

  min_capacity       = 2
  max_capacity       = 4
  resource_id        = "service/${aws_ecs_cluster.lms.name}/${each.value.name}"
  scalable_dimension = "ecs:service:DesiredCount"
  service_namespace  = "ecs"
}

resource "aws_appautoscaling_policy" "cpu" {
  for_each = aws_appautoscaling_target.microservicios

  name               = "lms-global08-escalado-cpu-${each.key}-${var.environment}"
  policy_type        = "TargetTrackingScaling"
  resource_id        = each.value.resource_id
  scalable_dimension = each.value.scalable_dimension
  service_namespace  = each.value.service_namespace

  target_tracking_scaling_policy_configuration {
    target_value       = 60
    scale_in_cooldown  = 300
    scale_out_cooldown = 60

    predefined_metric_specification {
      predefined_metric_type = "ECSServiceAverageCPUUtilization"
    }
  }
}
