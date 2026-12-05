resource "aws_scheduler_schedule_group" "notificaciones" {
  count = length(var.instituciones_notificaciones) > 0 ? 1 : 0

  name = "lms-global08-notificaciones-${var.environment}"
}

resource "aws_iam_role" "programacion_notificaciones" {
  for_each = var.instituciones_notificaciones

  name = "lms-global08-envios-${each.key}-${var.environment}"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Principal = {
        Service = "scheduler.amazonaws.com"
      }
      Action = "sts:AssumeRole"
      Condition = {
        StringEquals = {
          "aws:SourceAccount" = split(":", aws_cloudwatch_event_bus.lms.arn)[4]
        }
        ArnEquals = {
          "aws:SourceArn" = aws_scheduler_schedule_group.notificaciones[0].arn
        }
      }
    }]
  })
}

resource "aws_iam_role_policy" "programacion_notificaciones" {
  for_each = var.instituciones_notificaciones

  name = "lms-global08-invocar-notificaciones-${var.environment}"
  role = aws_iam_role.programacion_notificaciones[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["lambda:InvokeFunction"]
      Resource = aws_lambda_function.notificaciones[each.key].arn
    }]
  })
}

resource "aws_scheduler_schedule" "notificaciones" {
  for_each = var.instituciones_notificaciones

  name                         = "lms-global08-notificaciones-${each.key}-${var.environment}"
  group_name                   = aws_scheduler_schedule_group.notificaciones[0].name
  schedule_expression          = "rate(5 minutes)"
  schedule_expression_timezone = "America/Lima"
  state                        = var.notificaciones_habilitadas ? "ENABLED" : "DISABLED"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.notificaciones[each.key].arn
    role_arn = aws_iam_role.programacion_notificaciones[each.key].arn
    input    = jsonencode({ institucion_id = each.value.institucion_id })

    retry_policy {
      maximum_event_age_in_seconds = 300
      maximum_retry_attempts       = 3
    }
  }

  depends_on = [aws_iam_role_policy.programacion_notificaciones]
}
