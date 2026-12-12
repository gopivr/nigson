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

variable "zone_subdomain" {
  description = <<-EOT
    DNS label of this environment's Route53 zone under domain_name. Default: the environment
    name (stage.<domain>), or the apex <domain> for prod. "" forces the apex. Set a label such
    as "shop" to keep the domain's DNS at the registrar and delegate only <label>.<domain> with
    NS records there, as stage does.
  EOT
  type        = string
  default     = null
  validation {
    condition     = var.zone_subdomain == null || can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)?$", var.zone_subdomain))
    error_message = "Use a single DNS label such as shop, or \"\" for the apex."
  }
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

variable "malware_scanner" {
  description = <<-EOT
    Upload malware scanner: "guardduty" (GuardDuty Malware Protection for S3), "clamav"
    (a ClamAV sidecar in the Integration task; creates the nigson/<env>/clamav image
    repository) or "none" (stage only: Commerce promotes uploads unscanned).
  EOT
  type        = string
  default     = "guardduty"
  validation {
    condition     = contains(["guardduty", "clamav", "none"], var.malware_scanner) && (var.malware_scanner != "none" || var.environment == "stage")
    error_message = "malware_scanner must be guardduty, clamav or none, and none is allowed only in stage."
  }
}

variable "delegated_subdomains" {
  description = "Prod (apex zone): subdomains whose Route53 zones in this account are delegated with NS records, e.g. [\"stage\"] for stage.<domain>."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for name in var.delegated_subdomains : can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", name))])
    error_message = "Use single DNS labels such as stage."
  }
}

variable "dns_records" {
  description = <<-EOT
    Extra records in the environment zone, keyed by any stable label: mail (MX, SPF/DKIM/DMARC
    TXT), site verification and similar. name is relative to the zone ("" for the apex).
    Copy them from the old DNS provider before moving the domain's name servers.
  EOT
  type = map(object({
    name    = string
    type    = string
    ttl     = optional(number, 300)
    records = list(string)
  }))
  default = {}
  validation {
    condition = alltrue([for record in values(var.dns_records) :
      contains(["A", "AAAA", "CNAME", "MX", "TXT", "CAA", "SRV"], record.type) && length(record.records) > 0 &&
      !contains(["api", "auth", "identity-admin"], record.name) && !(record.name == "" && contains(["A", "AAAA", "CNAME"], record.type))
    ])
    error_message = "Allowed types: A, AAAA, CNAME, MX, TXT, CAA, SRV. The apex address and the api/auth/identity-admin names belong to Terraform."
  }
}

variable "email_from" {
  description = "Sender of Keycloak verification email (Amazon SES). Its domain must be an SES identity in this account and region."
  type        = string
  default     = "no-reply@nigson.com"
  validation {
    condition     = can(regex("^[A-Za-z0-9._%+-]{1,64}@[a-z0-9-]+(\\.[a-z0-9-]+)+$", var.email_from))
    error_message = "Use a plain address such as no-reply@nigson.com."
  }
}

variable "manage_email_identity" {
  description = <<-EOT
    Create the SES domain identity (Easy DKIM) for the email_from domain. SES identities
    are per region: exactly one foundation per region owns it and any other in the same
    region looks it up (stage and prod each own one, in different regions). The foundation
    whose zone is that domain (prod) publishes its own DKIM records; other regions' records
    go in that zone's dns_records, or at the registrar before the zone moves to Route53.
  EOT
  type        = bool
  default     = false
}
