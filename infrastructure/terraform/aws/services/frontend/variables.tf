variable "expected_account_id" { type = string }
variable "region" { type = string }
variable "environment" { type = string }
variable "state_bucket" { type = string }

variable "release_id" {
  description = "S3 prefix releases/<release_id> to serve; the workflow uploads it before applying."
  type        = string
  validation {
    condition     = can(regex("^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$", var.release_id))
    error_message = "Use an immutable release identifier (the Git commit SHA)."
  }
}

variable "www_redirect" {
  description = "Also serve www.<zone> and redirect it to the apex (prod, where the zone is the apex domain)."
  type        = bool
  default     = false
}
