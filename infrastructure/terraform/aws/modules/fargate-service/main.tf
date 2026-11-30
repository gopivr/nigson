terraform {
  required_version = ">= 1.12.2, < 2.0.0"
  required_providers {
    aws = { source = "hashicorp/aws", version = "6.15.0" }
  }
}

locals {
  p      = var.platform
  family = "nigson-${local.p.environment}-${var.name}"
  main   = one([for name, container in var.containers : name if container.kind == "main"])
  inits  = [for name, container in var.containers : name if container.kind == "init"]

  secret_refs = distinct(flatten([for container in values(var.containers) : values(container.secrets)]))
  ssm_arns    = [for ref in local.secret_refs : ref if startswith(ref, "arn:aws:ssm:")]
  # Secrets Manager references may select a JSON key (arn:...:secret:name:key::).
  sm_arns = distinct([for ref in local.secret_refs : join(":", slice(split(":", ref), 0, 7)) if startswith(ref, "arn:aws:secretsmanager:")])

  container_definitions = [for name, container in var.containers : merge({
    name                   = name
    image                  = container.image
    essential              = container.kind == "main"
    user                   = container.user
    readonlyRootFilesystem = true
    stopTimeout            = container.stop_timeout
    environment            = [for key, value in container.environment : { name = key, value = value }]
    secrets                = [for key, ref in container.secrets : { name = key, valueFrom = ref }]
    mountPoints            = [for path, volume in container.mounts : { sourceVolume = volume, containerPath = path, readOnly = false }]
    linuxParameters        = { capabilities = { drop = ["ALL"] }, initProcessEnabled = true }
    portMappings           = container.kind == "main" ? [for port in concat([var.port], var.extra_ports) : { containerPort = port, protocol = "tcp" }] : []
    logConfiguration = { logDriver = "awslogs", options = {
      awslogs-group = aws_cloudwatch_log_group.service.name, awslogs-region = local.p.region, awslogs-stream-prefix = name
    } }
    dependsOn = (container.kind == "main" ? [for init in local.inits : { containerName = init, condition = var.containers[init].main_waits_for }] :
      container.kind == "sidecar" ? [{ containerName = local.main, condition = "START" }] :
    [for name in container.start_after : { containerName = name, condition = "SUCCESS" }])
    },
    container.command == null ? {} : { command = container.command },
    container.health_check == null ? {} : { healthCheck = { command = container.health_check, interval = 30, timeout = 5, retries = 3, startPeriod = 120 } }
  )]
}

resource "aws_cloudwatch_log_group" "service" {
  name              = "/nigson/${local.p.environment}/${var.name}"
  retention_in_days = local.p.log_retention
}

data "aws_iam_policy_document" "ecs_tasks" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.p.account_id]
    }
  }
}

# Used only by ECS to pull images, write logs and inject secrets.
resource "aws_iam_role" "execution" {
  name               = "${local.family}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy" "execution" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = concat(
    [
      { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      { Effect = "Allow", Action = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"], Resource = "arn:aws:ecr:${local.p.region}:${local.p.account_id}:repository/nigson/${local.p.environment}/*" },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.service.arn}:*" },
    ],
    length(local.ssm_arns) == 0 ? [] : [{ Effect = "Allow", Action = ["ssm:GetParameters"], Resource = local.ssm_arns }],
    length(local.sm_arns) == 0 ? [] : [{ Effect = "Allow", Action = ["secretsmanager:GetSecretValue"], Resource = local.sm_arns }],
  ) })
}

# The application's own AWS identity.
resource "aws_iam_role" "task" {
  name               = "${local.family}-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy" "task" {
  count  = length(var.task_policy_statements) == 0 ? 0 : 1
  role   = aws_iam_role.task.id
  policy = jsonencode({ Version = "2012-10-17", Statement = var.task_policy_statements })
}

resource "aws_ecs_task_definition" "service" {
  family                   = local.family
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = tostring(var.cpu)
  memory                   = tostring(var.memory)
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  dynamic "volume" {
    for_each = toset(var.volumes)
    content { name = volume.value }
  }
  container_definitions = jsonencode(local.container_definitions)
  depends_on            = [aws_iam_role_policy.execution]
}

resource "aws_service_discovery_service" "service" {
  name = var.name
  dns_config {
    namespace_id   = local.p.namespace_id
    routing_policy = "MULTIVALUE"
    dns_records {
      ttl  = 10
      type = "A"
    }
  }
  force_destroy = true
}

resource "aws_lb_target_group" "service" {
  count                = length(var.routes) == 0 ? 0 : 1
  name                 = local.family
  port                 = var.port
  protocol             = var.target_protocol
  target_type          = "ip"
  vpc_id               = local.p.vpc_id
  deregistration_delay = 30
  health_check {
    path                = var.health_check.path
    port                = var.health_check.port
    protocol            = var.health_check.protocol
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener_rule" "route" {
  for_each     = { for route in var.routes : tostring(route.priority) => route }
  listener_arn = local.p.https_listener
  priority     = each.value.priority
  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.service[0].arn
  }
  condition {
    host_header { values = each.value.hosts }
  }
  dynamic "condition" {
    for_each = length(each.value.paths) == 0 ? [] : [each.value.paths]
    content {
      path_pattern { values = condition.value }
    }
  }
  dynamic "condition" {
    for_each = length(each.value.methods) == 0 ? [] : [each.value.methods]
    content {
      http_request_method { values = condition.value }
    }
  }
  dynamic "condition" {
    for_each = length(each.value.source_ips) == 0 ? [] : [each.value.source_ips]
    content {
      source_ip { values = condition.value }
    }
  }
  lifecycle {
    precondition {
      condition     = length(each.value.hosts) + length(each.value.paths) + length(each.value.methods) + length(each.value.source_ips) <= 5
      error_message = "An ALB rule allows at most 5 condition values; split the paths into more routes."
    }
  }
}

resource "aws_ecs_service" "service" {
  name                               = local.family
  cluster                            = local.p.cluster_arn
  task_definition                    = aws_ecs_task_definition.service.arn
  desired_count                      = var.desired_count
  platform_version                   = "LATEST"
  enable_execute_command             = false
  deployment_minimum_healthy_percent = var.replace_before_start ? 0 : 100
  deployment_maximum_percent         = var.replace_before_start ? 100 : 200
  health_check_grace_period_seconds  = length(var.routes) == 0 ? null : var.health_grace_seconds
  wait_for_steady_state              = true
  propagate_tags                     = "SERVICE"

  capacity_provider_strategy {
    capacity_provider = var.use_spot ? "FARGATE_SPOT" : "FARGATE"
    weight            = 1
  }

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = local.p.private_subnets
    security_groups  = [local.p.security_groups[var.name]]
    assign_public_ip = false
  }

  dynamic "load_balancer" {
    for_each = aws_lb_target_group.service
    content {
      target_group_arn = load_balancer.value.arn
      container_name   = local.main
      container_port   = var.port
    }
  }

  service_registries {
    registry_arn = aws_service_discovery_service.service.arn
  }

  timeouts {
    create = "30m"
    update = "30m"
  }

  # Desired count is owned by the scaling target below (it also drives nightly shutdown).
  lifecycle { ignore_changes = [desired_count] }
  depends_on = [aws_lb_listener_rule.route]
}

resource "aws_appautoscaling_target" "service" {
  service_namespace  = "ecs"
  scalable_dimension = "ecs:service:DesiredCount"
  resource_id        = "service/${local.p.cluster_name}/${aws_ecs_service.service.name}"
  min_capacity       = var.desired_count
  max_capacity       = var.desired_count
}

resource "aws_appautoscaling_scheduled_action" "nightly" {
  for_each = local.p.nightly_shutdown ? {
    stop  = { schedule = local.p.shutdown_cron, capacity = 0 }
    start = { schedule = local.p.startup_cron, capacity = var.desired_count }
  } : {}
  name               = "${local.family}-${each.key}"
  service_namespace  = aws_appautoscaling_target.service.service_namespace
  resource_id        = aws_appautoscaling_target.service.resource_id
  scalable_dimension = aws_appautoscaling_target.service.scalable_dimension
  schedule           = each.value.schedule
  scalable_target_action {
    min_capacity = each.value.capacity
    max_capacity = each.value.capacity
  }
}
