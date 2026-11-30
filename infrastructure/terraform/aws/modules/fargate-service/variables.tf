variable "name" {
  description = "Service name, e.g. commerce. Must match a foundation security group."
  type        = string
}

variable "platform" {
  description = "The foundation 'platform' output."
  type        = any
}

variable "cpu" {
  type    = number
  default = 512
}

variable "memory" {
  type    = number
  default = 1024
}

variable "port" {
  type = number
}

variable "containers" {
  description = <<-EOT
    Containers by name. kind is "main" (exactly one, essential, receives traffic),
    "init" (must exit 0 before main starts) or "sidecar" (non-essential, starts after main).
    environment holds plain values; secrets maps env names to SSM/Secrets Manager ARNs.
  EOT
  type = map(object({
    kind         = string
    image        = string
    command      = optional(list(string))
    user         = optional(string, "10001:10001")
    environment  = optional(map(string), {})
    secrets      = optional(map(string), {})
    mounts       = optional(map(string), { "/tmp" = "tmp" })
    health_check = optional(list(string))
    stop_timeout = optional(number, 30)
    # Init containers only: other init containers that must succeed first, and what
    # the main container waits for ("SUCCESS", or "COMPLETE" to tolerate failure).
    start_after    = optional(list(string), [])
    main_waits_for = optional(string, "SUCCESS")
  }))
  validation {
    condition     = length([for container in values(var.containers) : container if container.kind == "main"]) == 1 && alltrue([for container in values(var.containers) : contains(["main", "init", "sidecar"], container.kind)])
    error_message = "Define exactly one main container; others must be init or sidecar."
  }
  validation {
    condition = alltrue([for container in values(var.containers) :
      contains(["SUCCESS", "COMPLETE"], container.main_waits_for) && alltrue([for name in container.start_after : contains(keys(var.containers), name)])
    ])
    error_message = "main_waits_for must be SUCCESS or COMPLETE, and start_after must name defined containers."
  }
}

variable "extra_ports" {
  description = "Additional container ports on the main container (e.g. a health/management port)."
  type        = list(number)
  default     = []
}

variable "volumes" {
  type    = list(string)
  default = ["tmp"]
}

variable "routes" {
  description = "ALB listener rules forwarding to this service. Each rule allows at most 5 condition values in total."
  type = list(object({
    priority   = number
    hosts      = list(string)
    paths      = optional(list(string), [])
    methods    = optional(list(string), [])
    source_ips = optional(list(string), [])
  }))
  default = []
}

variable "target_protocol" {
  type    = string
  default = "HTTP"
}

variable "health_check" {
  type = object({
    path     = string
    port     = optional(string, "traffic-port")
    protocol = optional(string, "HTTP")
  })
  default = { path = "/actuator/health/readiness" }
}

variable "health_grace_seconds" {
  type    = number
  default = 300
}

variable "task_policy_statements" {
  description = "IAM statements for the application's own AWS access (task role)."
  type        = any
  default     = []
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "replace_before_start" {
  description = "Stop the running task before starting its replacement (brief downtime, no two versions side by side). For single-replica clustered services such as Keycloak."
  type        = bool
  default     = false
}

variable "use_spot" {
  description = "Run on Fargate Spot (~70% cheaper; tasks can be interrupted and are replaced automatically)."
  type        = bool
  default     = true
}
