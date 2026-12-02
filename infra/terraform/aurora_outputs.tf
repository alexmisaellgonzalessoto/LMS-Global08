output "aurora_endpoint_escritura" {
  description = "Endpoint del cluster para operaciones de escritura."
  value       = aws_rds_cluster.aurora.endpoint
}

output "aurora_endpoint_lectura" {
  description = "Endpoint del cluster para conexiones de lectura."
  value       = aws_rds_cluster.aurora.reader_endpoint
}

output "aurora_puerto" {
  description = "Puerto de conexion a Aurora PostgreSQL."
  value       = aws_rds_cluster.aurora.port
}

output "aurora_base_datos" {
  description = "Nombre de la base de datos inicial del LMS."
  value       = aws_rds_cluster.aurora.database_name
}
