variable "expected_account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.expected_account_id))
    error_message = "Supply the twelve-digit AWS account ID."
  }
}

variable "region" {
  type    = string
  default = "eu-west-1"
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["stage", "prod"], var.environment)
    error_message = "Choose stage or prod."
  }
}

variable "domain_name" {
  type    = string
  default = "nigson.com"
}

variable "vpc_cidr" {
  type    = string
  default = "10.40.0.0/16"
}

variable "product_phase" {
  type    = number
  default = 1
  validation {
    condition     = contains([1, 2, 3, 4], var.product_phase)
    error_message = "BP1-BP4 are supported; BP5 adds the AI service and needs its own root."
  }
}

variable "nat_instance_type" {
  description = "Single NAT instance for private task egress (fixed egress IP). t4g.nano is enough for staging."
  type        = string
  default     = "t4g.nano"
}

variable "database_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "database_storage_gib" {
  type    = number
  default = 20
}

variable "database_backup_retention_days" {
  type    = number
  default = 1
}

variable "protect_data" {
  description = "Deletion protection and final snapshot for RDS/S3/ECR. Keep true for prod."
  type        = bool
  default     = false
}

variable "log_retention_days" {
  type    = number
  default = 7
}

variable "identity_admin_cidrs" {
  description = "Operator CIDRs allowed to reach identity-admin.<zone> in addition to the NAT egress IP."
  type        = list(string)
  default     = []
}

variable "nightly_shutdown" {
  description = "Stop RDS overnight (UTC) to cut cost; services scale to zero with the same flag in their roots."
  type        = bool
  default     = false
}

variable "shutdown_cron" {
  type    = string
  default = "cron(0 21 * * ? *)"
}

variable "startup_cron" {
  type    = string
  default = "cron(0 6 * * ? *)"
}

variable "alert_email" {
  description = "Optional operator email for alarms (SNS sends a confirmation email first)."
  type        = string
  default     = null
}

variable "guardduty_malware_protection" {
  description = "Scan quarantine uploads with GuardDuty Malware Protection for S3. Off where an organization SCP denies guardduty:CreateMalwareProtectionPlan; uploads then never become CLEAN (they are rejected after NIGSON_ASSET_SCAN_DEADLINE_HOURS)."
  type        = bool
  default     = true
}
