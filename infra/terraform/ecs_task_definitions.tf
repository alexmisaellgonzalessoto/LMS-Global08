resource "aws_ecs_task_definition" "microservicios" {
  for_each = aws_ecr_repository.microservicios

  family                   = "lms-global08-${each.key}-${var.environment}"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.ecs_execution.arn
  task_role_arn            = aws_iam_role.microservicios[each.key].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name                   = each.key
    image                  = "${each.value.repository_url}@${var.imagenes_microservicios[each.key]}"
    essential              = true
    readonlyRootFilesystem = true

    portMappings = [{
      containerPort = 3000
      protocol      = "tcp"
    }]

    environment = concat([
      { name = "PORT", value = "3000" },
      { name = "NODE_ENV", value = "production" },
      { name = "AWS_REGION", value = var.aws_region },
      { name = "COGNITO_USER_POOL_ID", value = aws_cognito_user_pool.lms.id },
      { name = "COGNITO_CLIENT_ID", value = aws_cognito_user_pool_client.frontend.id }
      ], each.key == "tareas" ? [
      { name = "EVENTBRIDGE_BUS_ARN", value = aws_cloudwatch_event_bus.lms.arn }
      ] : [], each.key == "archivos" ? [
      { name = "S3_MATERIALES_BUCKET", value = aws_s3_bucket.materiales.id }
    ] : [])

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.microservicios[each.key].name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "contenedores"
      }
    }
  }])

  tags = {
    Name     = "lms-global08-tarea-${each.key}-${var.environment}"
    Servicio = each.key
  }

  depends_on = [
    aws_iam_role_policy_attachment.ecs_execution,
    aws_iam_role_policy.archivos_materiales
  ]
}
