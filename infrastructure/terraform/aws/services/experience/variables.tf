variable "expected_account_id" { type = string }
variable "region" { type = string }
variable "environment" { type = string }
variable "state_bucket" { type = string }

variable "image_tag" {
  description = "Immutable image tag (a 40-hex source hash computed by the workflow) already pushed to ECR."
  type        = string
  validation {
    condition     = can(regex("^[a-f0-9]{40}$", var.image_tag))
    error_message = "Use the 40-hex image tag computed by the deploy workflow."
  }
}

variable "cpu" {
  type    = number
  default = 256
}

variable "memory" {
  type    = number
  default = 1024
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "use_spot" {
  type    = bool
  default = true
}

variable "settings" {
  description = "Reviewed feature/provider settings (plain values). Secrets go in secret_names."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for key in keys(var.settings) : !can(regex("(?:PASSWORD|SECRET(?:_KEY)?|TOKEN|API_KEY|PRIVATE_KEY(?:_PKCS8_BASE64)?|LOCAL_KEY|CREDENTIALS?)$", key))])
    error_message = "Secret values must be referenced through secret_names, never placed in settings."
  }
}

variable "secret_names" {
  description = "Env var names read from SSM SecureString /nigson/<env>/<service>/<NAME>. Create the parameters first; a missing one stops the task from starting."
  type        = set(string)
  default     = []
}

variable "content_allowed_hosts" {
  description = "Extra hosts (besides this environment's own site) that published CMS links, buttons and embeds may point to."
  type        = list(string)
  default     = []
}

variable "distributor_recipient_group" {
  description = "Logical staff review destination recorded for wholesale, distributor and affiliate applications."
  type        = string
  default     = "sales-partner-review"
  validation {
    condition     = can(regex("^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$", var.distributor_recipient_group))
    error_message = "Use a recipient group containing letters, numbers, dots, underscores, colons or hyphens."
  }
}

variable "distributor_required_document_types" {
  description = "Comma-separated evidence types required for wholesaler and distributor applications; affiliates do not require documents."
  type        = string
  default     = "CAC_CERTIFICATE"
  validation {
    condition     = can(regex("^[A-Z][A-Z0-9_]{1,39}(,[A-Z][A-Z0-9_]{1,39})*$", var.distributor_required_document_types))
    error_message = "Use one or more uppercase document types, such as CAC_CERTIFICATE."
  }
}
