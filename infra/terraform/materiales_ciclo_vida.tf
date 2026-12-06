resource "aws_s3_bucket_lifecycle_configuration" "materiales" {
  bucket = aws_s3_bucket.materiales.id

  rule {
    id     = "limpiando-versiones-antiguas-y-cargas-incompletas"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }

  depends_on = [aws_s3_bucket_versioning.materiales]
}
