# Product file storage: uploads land in the quarantine bucket, GuardDuty Malware
# Protection scans each new object version and tags it with its verdict, and
# Commerce copies clean bytes to public-media (served by CloudFront) or
# private-assets. All three buckets use this customer-managed key.
locals {
  file_buckets = ["quarantine", "public-media", "private-assets"]
}

data "aws_iam_policy_document" "files_key" {
  statement {
    sid       = "AccountAdministration"
    actions   = ["kms:*"]
    resources = ["*"]
    principals {
      type        = "AWS"
      identifiers = ["arn:aws:iam::${var.expected_account_id}:root"]
    }
  }
  # Product images are served from public-media through CloudFront origin access control.
  statement {
    sid       = "CloudFrontReadsPublicMedia"
    actions   = ["kms:Decrypt"]
    resources = ["*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.expected_account_id]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:aws:cloudfront::${var.expected_account_id}:distribution/*"]
    }
  }
}

resource "aws_kms_key" "files" {
  description         = "${local.prefix} product file storage (S3 SSE-KMS)"
  enable_key_rotation = true
  policy              = data.aws_iam_policy_document.files_key.json
}

resource "aws_kms_alias" "files" {
  name          = "alias/${local.prefix}-files"
  target_key_id = aws_kms_key.files.key_id
}

resource "aws_s3_bucket_server_side_encryption_configuration" "files" {
  for_each = toset(local.file_buckets)
  bucket   = aws_s3_bucket.data[each.key].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.files.arn
    }
    bucket_key_enabled = true
  }
}

# Browsers upload directly to quarantine with a presigned PUT from Commerce.
resource "aws_s3_bucket_cors_configuration" "quarantine" {
  bucket = aws_s3_bucket.data["quarantine"].id
  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = ["https://${local.zone_name}"]
    allowed_headers = ["*"]
    expose_headers  = ["ETag"]
    max_age_seconds = 300
  }
}

# GuardDuty Malware Protection for S3 (no GuardDuty detector needed). It writes the
# GuardDutyMalwareScanStatus tag on each scanned object version; Integration reads it.
data "aws_iam_policy_document" "malware_protection_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["malware-protection-plan.guardduty.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [var.expected_account_id]
    }
  }
}

resource "aws_iam_role" "malware_protection" {
  count              = var.malware_scanner == "guardduty" ? 1 : 0
  name               = "${local.prefix}-malware-protection"
  assume_role_policy = data.aws_iam_policy_document.malware_protection_trust.json
}

resource "aws_iam_role_policy" "malware_protection" {
  count = var.malware_scanner == "guardduty" ? 1 : 0
  role  = aws_iam_role.malware_protection[0].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Sid      = "ManagedEventRule", Effect = "Allow", Action = ["events:PutRule", "events:DeleteRule", "events:PutTargets", "events:RemoveTargets"],
      Resource = "arn:aws:events:${var.region}:${var.expected_account_id}:rule/DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*",
    Condition = { StringLike = { "events:ManagedBy" = "malware-protection-plan.guardduty.amazonaws.com" } } },
    { Sid = "MonitorManagedEventRule", Effect = "Allow", Action = ["events:DescribeRule", "events:ListTargetsByRule"],
    Resource = "arn:aws:events:${var.region}:${var.expected_account_id}:rule/DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*" },
    { Sid = "BucketEvents", Effect = "Allow", Action = ["s3:PutBucketNotification", "s3:GetBucketNotification", "s3:ListBucket"], Resource = aws_s3_bucket.data["quarantine"].arn },
    { Sid = "ValidationObject", Effect = "Allow", Action = ["s3:PutObject"], Resource = "${aws_s3_bucket.data["quarantine"].arn}/malware-protection-resource-validation-object" },
    { Sid = "ScanAndTag", Effect = "Allow", Action = ["s3:GetObject", "s3:GetObjectVersion", "s3:GetObjectTagging", "s3:GetObjectVersionTagging", "s3:PutObjectTagging", "s3:PutObjectVersionTagging"],
    Resource = "${aws_s3_bucket.data["quarantine"].arn}/*" },
    { Sid = "DecryptForScan", Effect = "Allow", Action = ["kms:GenerateDataKey", "kms:Decrypt"], Resource = aws_kms_key.files.arn,
    Condition = { StringLike = { "kms:ViaService" = "s3.${var.region}.amazonaws.com" } } },
  ] })
}

resource "aws_guardduty_malware_protection_plan" "quarantine" {
  count = var.malware_scanner == "guardduty" ? 1 : 0
  role  = aws_iam_role.malware_protection[0].arn
  protected_resource {
    s3_bucket {
      bucket_name = aws_s3_bucket.data["quarantine"].id
    }
  }
  actions {
    tagging {
      status = "ENABLED"
    }
  }
  depends_on = [aws_iam_role_policy.malware_protection]
}
