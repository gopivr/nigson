# Static microfrontends: private S3 + CloudFront. /api and /bff are proxied to the
# shared ALB (api.<zone>) with caching disabled.
locals {
  p           = data.terraform_remote_state.foundation.outputs.platform
  domain_name = local.p.zone_name
  # Prod also answers on www.<zone> and redirects it to the apex (routes.js).
  www     = var.www_redirect ? "www.${local.domain_name}" : null
  aliases = compact([local.domain_name, local.www])
}

resource "aws_acm_certificate" "frontend" {
  provider                  = aws.us_east_1
  domain_name               = local.domain_name
  subject_alternative_names = local.www == null ? [] : [local.www]
  validation_method         = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "frontend_validation" {
  zone_id = local.p.zone_id
  name    = one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_name if o.domain_name == local.domain_name])
  type    = one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_type if o.domain_name == local.domain_name])
  records = [one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_value if o.domain_name == local.domain_name])]
  ttl     = 60
}

resource "aws_route53_record" "frontend_validation_www" {
  count   = local.www == null ? 0 : 1
  zone_id = local.p.zone_id
  name    = one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_name if o.domain_name == local.www])
  type    = one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_type if o.domain_name == local.www])
  records = [one([for o in aws_acm_certificate.frontend.domain_validation_options : o.resource_record_value if o.domain_name == local.www])]
  ttl     = 60
}

resource "aws_acm_certificate_validation" "frontend" {
  provider                = aws.us_east_1
  certificate_arn         = aws_acm_certificate.frontend.arn
  validation_record_fqdns = concat([aws_route53_record.frontend_validation.fqdn], aws_route53_record.frontend_validation_www[*].fqdn)
}

resource "aws_cloudfront_origin_access_control" "frontend" {
  name                              = "nigson-${var.environment}-frontend"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}
resource "aws_cloudfront_cache_policy" "static" {
  name        = "nigson-${var.environment}-frontend-static"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 86400
  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = true
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "none" }
  }
}
resource "aws_cloudfront_cache_policy" "private" {
  name        = "nigson-${var.environment}-frontend-api-no-cache"
  min_ttl     = 0
  default_ttl = 0
  max_ttl     = 0
  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "none" }
  }
}
resource "aws_cloudfront_origin_request_policy" "api" {
  name = "nigson-${var.environment}-frontend-api"
  cookies_config { cookie_behavior = "all" }
  query_strings_config { query_string_behavior = "all" }
  headers_config {
    header_behavior = "allExcept"
    headers { items = ["Host"] }
  }
}
resource "aws_cloudfront_response_headers_policy" "static" {
  name = "nigson-${var.environment}-frontend-security"
  security_headers_config {
    content_type_options { override = true }
    frame_options {
      frame_option = "SAMEORIGIN"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    strict_transport_security {
      access_control_max_age_sec = 31536000
      override                   = true
    }
  }
}
resource "aws_cloudfront_function" "routes" {
  name    = "nigson-${var.environment}-frontend-routes"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = file("${path.module}/routes.js")
}
# Serves /media/* (product images). The resource and its AWS name keep "assets" so the
# in-use function and cache policy are updated in place, never deleted while attached.
resource "aws_cloudfront_function" "assets" {
  name    = "nigson-${var.environment}-frontend-assets"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = file("${path.module}/media.js")
}
# Public image keys are immutable (each revision is a new key), so they cache for a day.
resource "aws_cloudfront_cache_policy" "assets" {
  name        = "nigson-${var.environment}-frontend-assets"
  min_ttl     = 0
  default_ttl = 86400
  max_ttl     = 31536000
  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "none" }
  }
}
resource "aws_cloudfront_distribution" "frontend" {
  enabled         = true
  is_ipv6_enabled = true
  # Includes the Lagos edge location.
  price_class         = "PriceClass_200"
  aliases             = local.aliases
  default_root_object = "index.html"
  origin {
    origin_id                = "static"
    domain_name              = local.p.frontend_bucket.regional_domain_name
    origin_path              = "/releases/${var.release_id}"
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }
  # Product images (public-media bucket, SSE-KMS; the foundation key and bucket
  # policies allow this account's CloudFront distributions to read).
  origin {
    origin_id                = "media"
    domain_name              = local.p.buckets["public-media"].regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.frontend.id
  }
  origin {
    origin_id   = "backend"
    domain_name = local.p.hostnames.api
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }
  default_cache_behavior {
    target_origin_id           = "static"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.static.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.static.id
    compress                   = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.routes.arn
    }
  }
  dynamic "ordered_cache_behavior" {
    for_each = ["/api", "/api/*", "/bff", "/bff/*"]
    content {
      path_pattern             = ordered_cache_behavior.value
      target_origin_id         = "backend"
      viewer_protocol_policy   = "https-only"
      allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods           = ["GET", "HEAD"]
      cache_policy_id          = aws_cloudfront_cache_policy.private.id
      origin_request_policy_id = aws_cloudfront_origin_request_policy.api.id
    }
  }
  ordered_cache_behavior {
    # Product media only; /assets/* stays with the static site (logo, page images).
    path_pattern               = "/media/*"
    target_origin_id           = "media"
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.assets.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.static.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.assets.arn
    }
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.frontend.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}
resource "aws_s3_bucket_policy" "frontend" {
  bucket = local.p.frontend_bucket.name
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Principal = { Service = "cloudfront.amazonaws.com" }, Action = "s3:GetObject", Resource = "${local.p.frontend_bucket.arn}/*", Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.frontend.arn } } },
    { Effect = "Deny", Principal = "*", Action = "s3:*", Resource = [local.p.frontend_bucket.arn, "${local.p.frontend_bucket.arn}/*"], Condition = { Bool = { "aws:SecureTransport" = "false" } } }
  ] })
}
resource "aws_route53_record" "frontend" {
  for_each = toset(["A", "AAAA"])
  zone_id  = local.p.zone_id
  name     = local.domain_name
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.frontend.domain_name
    zone_id                = aws_cloudfront_distribution.frontend.hosted_zone_id
    evaluate_target_health = false
  }
}
resource "aws_route53_record" "frontend_www" {
  for_each = local.www == null ? toset([]) : toset(["A", "AAAA"])
  zone_id  = local.p.zone_id
  name     = local.www
  type     = each.key
  alias {
    name                   = aws_cloudfront_distribution.frontend.domain_name
    zone_id                = aws_cloudfront_distribution.frontend.hosted_zone_id
    evaluate_target_health = false
  }
}
output "url" { value = "https://${local.domain_name}" }
output "distribution_id" { value = aws_cloudfront_distribution.frontend.id }
