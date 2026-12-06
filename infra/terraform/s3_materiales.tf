resource "aws_s3_bucket" "materiales" {
  bucket        = var.materiales_bucket_nombre
  force_destroy = false

  tags = {
    Name = var.materiales_bucket_nombre
    Uso  = "materiales-y-entregas"
  }
}

resource "aws_s3_bucket_public_access_block" "materiales" {
  bucket                  = aws_s3_bucket.materiales.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "materiales" {
  bucket = aws_s3_bucket.materiales.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "materiales" {
  bucket = aws_s3_bucket.materiales.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "materiales" {
  bucket = aws_s3_bucket.materiales.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_policy" "materiales" {
  bucket = aws_s3_bucket.materiales.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.materiales.arn, "${aws_s3_bucket.materiales.arn}/*"]
      Condition = {
        Bool = {
          "aws:SecureTransport" = "false"
        }
      }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.materiales]
}
