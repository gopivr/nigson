# The environment zone. After the first apply, delegate it from the registrar
# (stage: NS records for "stage" in Squarespace) using the name_servers output.
resource "aws_route53_zone" "environment" {
  name          = local.zone_name
  comment       = "Nigson ${var.environment}"
  force_destroy = !var.protect_data
}

locals {
  hostnames = {
    api            = "api.${local.zone_name}"
    auth           = "auth.${local.zone_name}"
    identity_admin = "identity-admin.${local.zone_name}"
  }
}

resource "aws_acm_certificate" "edge" {
  domain_name               = local.hostnames.api
  subject_alternative_names = [local.hostnames.auth, local.hostnames.identity_admin]
  validation_method         = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "edge_validation" {
  for_each = local.hostnames
  zone_id  = aws_route53_zone.environment.zone_id
  name     = one([for option in aws_acm_certificate.edge.domain_validation_options : option.resource_record_name if option.domain_name == each.value])
  type     = one([for option in aws_acm_certificate.edge.domain_validation_options : option.resource_record_type if option.domain_name == each.value])
  records  = [one([for option in aws_acm_certificate.edge.domain_validation_options : option.resource_record_value if option.domain_name == each.value])]
  ttl      = 60
}

resource "aws_acm_certificate_validation" "edge" {
  certificate_arn         = aws_acm_certificate.edge.arn
  validation_record_fqdns = [for record in aws_route53_record.edge_validation : record.fqdn]
}

# One shared ALB for every public host. Service roots add their own listener rules.
resource "aws_lb" "edge" {
  name                       = "${local.prefix}-edge"
  internal                   = false
  load_balancer_type         = "application"
  subnets                    = [for subnet in aws_subnet.public : subnet.id]
  security_groups            = [aws_security_group.alb.id]
  drop_invalid_header_fields = true
  desync_mitigation_mode     = "strictest"
  idle_timeout               = 60
  enable_deletion_protection = var.protect_data
}

resource "aws_lb_listener" "http" {
  load_balancer_arn = aws_lb.edge.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.edge.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.edge.certificate_arn
  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
}

# Private routes are never public, including prefix variants.
resource "aws_lb_listener_rule" "deny_internal" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 1
  action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Not found"
      status_code  = "404"
    }
  }
  condition {
    path_pattern { values = ["/internal", "/internal/*", "/internal*"] }
  }
}

resource "aws_route53_record" "edge" {
  for_each = local.hostnames
  zone_id  = aws_route53_zone.environment.zone_id
  name     = each.value
  type     = "A"
  alias {
    name                   = aws_lb.edge.dns_name
    zone_id                = aws_lb.edge.zone_id
    evaluate_target_health = false
  }
}
