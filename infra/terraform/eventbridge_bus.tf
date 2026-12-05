resource "aws_cloudwatch_event_bus" "lms" {
  name        = "lms-global08-eventos-${var.environment}"
  description = "Eventos de tareas y procesos del LMS Global08."

  tags = {
    Name = "lms-global08-eventos-${var.environment}"
  }
}

output "eventbridge_bus_arn" {
  description = "ARN del bus para configurar el emisor de eventos del LMS."
  value       = aws_cloudwatch_event_bus.lms.arn
}
