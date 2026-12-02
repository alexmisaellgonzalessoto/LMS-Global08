resource "aws_backup_vault" "lms" {
  name          = "lms-global08-respaldos-${var.environment}"
  force_destroy = false

  tags = {
    Name = "lms-global08-respaldos-${var.environment}"
  }
}
