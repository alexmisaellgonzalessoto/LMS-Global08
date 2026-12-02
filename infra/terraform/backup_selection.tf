resource "aws_backup_selection" "aurora" {
  name         = "lms-global08-respaldo-aurora-${var.environment}"
  plan_id      = aws_backup_plan.lms.id
  iam_role_arn = aws_iam_role.backup.arn

  resources = [aws_rds_cluster.aurora.arn]

  depends_on = [aws_iam_role_policy_attachment.backup]
}
