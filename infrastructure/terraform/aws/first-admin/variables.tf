variable "expected_account_id" { type = string }
variable "region" { type = string }
variable "environment" { type = string }
variable "state_bucket" { type = string }

variable "image_tag" {
  description = "Operations image tag (the identity source hash computed by the workflow)."
  type        = string
  validation {
    condition     = can(regex("^[a-f0-9]{40}$", var.image_tag))
    error_message = "Use the 40-hex image tag computed by the workflow."
  }
}

variable "keycloak_user_id" {
  description = "Keycloak user ID (the token subject) of the person to make the first administrator. They must have signed in once."
  type        = string
  sensitive   = true
  validation {
    condition     = can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.keycloak_user_id))
    error_message = "Use the lowercase Keycloak user ID (a UUID)."
  }
}

variable "reason" {
  description = "Why this person is being made the first administrator (10-500 characters)."
  type        = string
  validation {
    condition     = length(trimspace(var.reason)) >= 10 && length(var.reason) <= 500
    error_message = "Give a reason of 10 to 500 characters."
  }
}

variable "roles" {
  description = "Staff roles to grant; must include ADMIN."
  type        = list(string)
  default     = ["ADMIN", "FINANCE", "CONTENT_PUBLISHER"]
  validation {
    condition = contains(var.roles, "ADMIN") && length(distinct(var.roles)) == length(var.roles) && alltrue([
      for role in var.roles : contains(["ADMIN", "CONTENT_EDITOR", "CONTENT_PUBLISHER", "SALES", "OPERATIONS", "FINANCE", "ANALYST"], role)
    ])
    error_message = "Roles must be distinct staff roles and include ADMIN."
  }
}

variable "run" {
  description = "Run the grant task during apply (false only defines it, for tests and plans)."
  type        = bool
  default     = true
}
