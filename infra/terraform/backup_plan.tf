resource "aws_backup_plan" "lms" {
  name = "lms-global08-plan-respaldos-${var.environment}"

  rule {
    rule_name         = "respaldo-diario"
    target_vault_name = aws_backup_vault.lms.name
    schedule          = "cron(0 8 * * ? *)"
    start_window      = 60
    completion_window = 180

    lifecycle {
      delete_after = 30
    }
  }

  tags = {
    Name = "lms-global08-plan-respaldos-${var.environment}"
  }
}
