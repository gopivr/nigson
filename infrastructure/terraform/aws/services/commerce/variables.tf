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

variable "checkout_enabled" {
  description = "Paystack payments, order checkout and PandaGo delivery quotes. Requires the provider/approval parameters listed in secret_names to exist in SSM first."
  type        = bool
  default     = false
}

variable "market_enablement" {
  description = "Prod only: lets an ADMIN enable a market whose tax (with approval reference), returns, retail book and NG delivery drafts are complete. Stage always allows it; Commerce refuses the prod flag elsewhere."
  type        = bool
  default     = false
}
