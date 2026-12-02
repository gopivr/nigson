# Network topology lives here so every service root only attaches to its own group.
locals {
  workloads = {
    commerce    = { port = 8081, public = true }
    experience  = { port = 8082, public = true }
    integration = { port = 8083, public = false }
    identity    = { port = 8443, public = true }
  }
  # Explicit private east-west calls. Nothing else may talk task-to-task.
  private_routes = {
    commerce-integration = { source = "commerce", target = "integration" }
    commerce-experience  = { source = "commerce", target = "experience" }
    experience-commerce  = { source = "experience", target = "commerce" }
    integration-commerce = { source = "integration", target = "commerce" }
  }
  # Integration owns SMTP email delivery; Keycloak sends verification email to SES on 587.
  mail_ports = merge(
    { for pair in setproduct(["integration"], [465, 587]) : "${pair[0]}-${pair[1]}" => { service = pair[0], port = pair[1] } },
    { identity-587 = { service = "identity", port = 587 } }
  )
  # Keycloak serves TLS on 8443 and health on 9000.
  alb_targets = merge(
    { for name, workload in local.workloads : name => { service = name, port = workload.port } if workload.public },
    { identity-health = { service = "identity", port = 9000 } }
  )
}

resource "aws_security_group" "alb" {
  name        = "${local.prefix}-alb"
  description = "Public HTTPS ingress to the shared ALB"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "alb" {
  for_each          = toset(["80", "443"])
  security_group_id = aws_security_group.alb.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
  description       = "Public HTTP(S); listener rules restrict hosts and paths"
}

resource "aws_security_group" "workload" {
  for_each    = local.workloads
  name        = "${local.prefix}-${each.key}"
  description = "${each.key} tasks: explicit ingress and egress only"
  vpc_id      = aws_vpc.main.id
  tags        = { Service = each.key }
}

resource "aws_vpc_security_group_egress_rule" "alb_to_workload" {
  for_each                     = local.alb_targets
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.workload[each.value.service].id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_ingress_rule" "workload_from_alb" {
  for_each                     = local.alb_targets
  security_group_id            = aws_security_group.workload[each.value.service].id
  referenced_security_group_id = aws_security_group.alb.id
  ip_protocol                  = "tcp"
  from_port                    = each.value.port
  to_port                      = each.value.port
}

resource "aws_vpc_security_group_egress_rule" "workload_https" {
  for_each          = local.workloads
  security_group_id = aws_security_group.workload[each.key].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
  description       = "AWS APIs, identity and provider HTTPS through the NAT instance"
}

resource "aws_vpc_security_group_egress_rule" "workload_mail" {
  for_each          = local.mail_ports
  security_group_id = aws_security_group.workload[each.value.service].id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = each.value.port
  to_port           = each.value.port
  description       = "SMTP submission"
}

resource "aws_vpc_security_group_egress_rule" "private_route" {
  for_each                     = local.private_routes
  security_group_id            = aws_security_group.workload[each.value.source].id
  referenced_security_group_id = aws_security_group.workload[each.value.target].id
  ip_protocol                  = "tcp"
  from_port                    = local.workloads[each.value.target].port
  to_port                      = local.workloads[each.value.target].port
}

resource "aws_vpc_security_group_ingress_rule" "private_route" {
  for_each                     = local.private_routes
  security_group_id            = aws_security_group.workload[each.value.target].id
  referenced_security_group_id = aws_security_group.workload[each.value.source].id
  ip_protocol                  = "tcp"
  from_port                    = local.workloads[each.value.target].port
  to_port                      = local.workloads[each.value.target].port
}

resource "aws_security_group" "database" {
  name        = "${local.prefix}-database"
  description = "PostgreSQL reachable only from workload tasks"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_egress_rule" "workload_database" {
  for_each                     = local.workloads
  security_group_id            = aws_security_group.workload[each.key].id
  referenced_security_group_id = aws_security_group.database.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_ingress_rule" "database_from_workload" {
  for_each                     = local.workloads
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.workload[each.key].id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

# Keycloak replicas form one Infinispan cluster (JDBC_PING discovery). During a
# rolling update the old and new task must reach each other on the JGroups ports,
# otherwise the new node sees a split brain and never becomes ready.
resource "aws_vpc_security_group_ingress_rule" "identity_cluster" {
  for_each                     = toset(["7800", "57800"])
  security_group_id            = aws_security_group.workload["identity"].id
  referenced_security_group_id = aws_security_group.workload["identity"].id
  ip_protocol                  = "tcp"
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
  description                  = "Keycloak cluster traffic between identity tasks"
}

resource "aws_vpc_security_group_egress_rule" "identity_cluster" {
  for_each                     = toset(["7800", "57800"])
  security_group_id            = aws_security_group.workload["identity"].id
  referenced_security_group_id = aws_security_group.workload["identity"].id
  ip_protocol                  = "tcp"
  from_port                    = tonumber(each.key)
  to_port                      = tonumber(each.key)
  description                  = "Keycloak cluster traffic between identity tasks"
}
