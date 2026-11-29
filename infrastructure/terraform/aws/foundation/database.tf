# One small PostgreSQL instance. Every owner keeps its own schema and roles, and
# Keycloak gets its own "keycloak" database; there is no shared SQL between owners.
data "aws_rds_engine_version" "postgres" {
  engine                 = "postgres"
  parameter_group_family = "postgres18"
  latest                 = true
}

# The public RDS CA bundle (not a secret) so tasks can use sslmode=verify-full.
data "http" "rds_ca" {
  url = "https://truststore.pki.rds.amazonaws.com/${var.region}/${var.region}-bundle.pem"
  lifecycle {
    postcondition {
      condition     = self.status_code == 200 && strcontains(self.response_body, "BEGIN CERTIFICATE")
      error_message = "Could not download the regional RDS CA bundle."
    }
  }
}

resource "aws_db_subnet_group" "main" {
  name       = local.prefix
  subnet_ids = [for subnet in aws_subnet.private : subnet.id]
}

resource "aws_db_parameter_group" "main" {
  name   = "${local.prefix}-postgres18"
  family = "postgres18"
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "aws_db_instance" "main" {
  identifier                   = local.prefix
  engine                       = "postgres"
  engine_version               = data.aws_rds_engine_version.postgres.version
  instance_class               = var.database_instance_class
  allocated_storage            = var.database_storage_gib
  max_allocated_storage        = var.database_storage_gib * 2
  storage_type                 = "gp3"
  storage_encrypted            = true
  db_name                      = "nigson"
  username                     = "nigson_admin"
  manage_master_user_password  = true
  db_subnet_group_name         = aws_db_subnet_group.main.name
  parameter_group_name         = aws_db_parameter_group.main.name
  vpc_security_group_ids       = [aws_security_group.database.id]
  publicly_accessible          = false
  multi_az                     = false
  backup_retention_period      = var.database_backup_retention_days
  deletion_protection          = var.protect_data
  skip_final_snapshot          = !var.protect_data
  final_snapshot_identifier    = var.protect_data ? "${local.prefix}-final" : null
  auto_minor_version_upgrade   = true
  apply_immediately            = true
  copy_tags_to_snapshot        = true
  performance_insights_enabled = false
}

# Optional overnight stop/start of RDS (pure AWS scheduler, no Lambda).
resource "aws_iam_role" "scheduler" {
  count = var.nightly_shutdown ? 1 : 0
  name  = "${local.prefix}-scheduler"
  assume_role_policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect    = "Allow", Principal = { Service = "scheduler.amazonaws.com" }, Action = "sts:AssumeRole",
    Condition = { StringEquals = { "aws:SourceAccount" = var.expected_account_id } }
  }] })
}

resource "aws_iam_role_policy" "scheduler" {
  count = var.nightly_shutdown ? 1 : 0
  role  = aws_iam_role.scheduler[0].id
  policy = jsonencode({ Version = "2012-10-17", Statement = [{
    Effect = "Allow", Action = ["rds:StopDBInstance", "rds:StartDBInstance"], Resource = aws_db_instance.main.arn
  }] })
}

resource "aws_scheduler_schedule" "database" {
  for_each = var.nightly_shutdown ? {
    stop  = { cron = var.shutdown_cron, action = "stopDBInstance" }
    start = { cron = var.startup_cron, action = "startDBInstance" }
  } : {}
  name                = "${local.prefix}-database-${each.key}"
  schedule_expression = each.value.cron
  flexible_time_window { mode = "OFF" }
  target {
    arn      = "arn:aws:scheduler:::aws-sdk:rds:${each.value.action}"
    role_arn = aws_iam_role.scheduler[0].arn
    input    = jsonencode({ DbInstanceIdentifier = aws_db_instance.main.identifier })
  }
}
