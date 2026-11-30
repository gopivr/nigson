# One-shot grant of the first Commerce staff administrator.
#
# Defines a task (operations image, grant_first_admin.py, Commerce runtime database
# role) and runs it once per distinct input during apply. The task refuses when an
# ACTIVE administrator already exists, so a repeated run cannot add a second
# "first" admin; later staff changes go through the admin UI (API-012).
# Destroying this stack removes the task definition only; granted roles remain.
locals {
  p      = data.terraform_remote_state.foundation.outputs.platform
  family = "nigson-${local.p.environment}-first-admin"
  issuer = "https://${local.p.hostnames.auth}/realms/nigson-${local.p.environment}"
  roles  = join(",", var.roles)
}

data "aws_ecr_image" "operations" {
  repository_name = "nigson/${local.p.environment}/operations"
  image_tag       = var.image_tag
}

resource "aws_cloudwatch_log_group" "grant" {
  name              = "/nigson/${local.p.environment}/first-admin"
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

# ECS only: pull the image, write logs, read the one database password.
resource "aws_iam_role" "execution" {
  name               = "${local.family}-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks.json
}

resource "aws_iam_role_policy" "execution" {
  role = aws_iam_role.execution.id
  policy = jsonencode({ Version = "2012-10-17", Statement = [
    { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
    { Effect = "Allow", Action = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"], Resource = "arn:aws:ecr:${local.p.region}:${local.p.account_id}:repository/nigson/${local.p.environment}/operations" },
    { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.grant.arn}:*" },
    { Effect = "Allow", Action = ["ssm:GetParameters"], Resource = local.p.secrets["commerce/app_password"] },
  ] })
}

resource "aws_ecs_task_definition" "grant" {
  family                   = local.family
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.execution.arn
  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }
  volume { name = "tmp" }
  # The person, roles and reason are run-time overrides, not part of the definition.
  container_definitions = jsonencode([{
    name                   = "grant"
    image                  = "${local.p.repositories.operations}@${data.aws_ecr_image.operations.image_digest}"
    command                = ["grant_first_admin.py"]
    essential              = true
    user                   = "10001:10001"
    readonlyRootFilesystem = true
    mountPoints            = [{ sourceVolume = "tmp", containerPath = "/tmp", readOnly = false }]
    linuxParameters        = { capabilities = { drop = ["ALL"] }, initProcessEnabled = true }
    environment = [for name, value in {
      APP_ENV             = local.p.environment
      GRANT_DATABASE_HOST = local.p.database_address
      GRANT_DATABASE_USER = "nigson_commerce_app"
      GRANT_DB_CA_PEM     = local.p.database_ca_pem
      GRANT_ISSUER        = local.issuer
    } : { name = name, value = value }]
    secrets = [{ name = "GRANT_DATABASE_PASSWORD", valueFrom = local.p.secrets["commerce/app_password"] }]
    logConfiguration = { logDriver = "awslogs", options = {
      awslogs-group = aws_cloudwatch_log_group.grant.name, awslogs-region = local.p.region, awslogs-stream-prefix = "grant"
    } }
  }])
  depends_on = [aws_iam_role_policy.execution]
}

# Runs the task and fails the apply unless it exits 0. Only a hash of the inputs is
# kept in state; the same inputs do not run again.
resource "terraform_data" "grant" {
  count            = var.run ? 1 : 0
  triggers_replace = [sha256(join("\n", [local.p.environment, var.keycloak_user_id, local.roles, var.reason]))]
  provisioner "local-exec" {
    interpreter = ["/bin/bash", "-c"]
    environment = {
      REGION          = local.p.region
      CLUSTER         = local.p.cluster_name
      TASK_DEFINITION = aws_ecs_task_definition.grant.arn
      SUBNETS         = join(",", local.p.private_subnets)
      SECURITY_GROUP  = local.p.security_groups["commerce"]
      LOG_GROUP       = aws_cloudwatch_log_group.grant.name
      GRANT_SUBJECT   = var.keycloak_user_id
      GRANT_ROLES     = local.roles
      GRANT_REASON    = var.reason
    }
    command = <<-EOT
      set -euo pipefail
      overrides=$(jq -cn --arg subject "$GRANT_SUBJECT" --arg roles "$GRANT_ROLES" --arg reason "$GRANT_REASON" \
        '{containerOverrides:[{name:"grant",environment:[{name:"GRANT_SUBJECT",value:$subject},{name:"GRANT_ROLES",value:$roles},{name:"GRANT_REASON",value:$reason}]}]}')
      # On-demand Fargate: a Spot interruption must not leave the outcome unknown.
      # A just-created execution role takes a short while to become usable by ECS,
      # so only that rejection is retried (nothing has run when it happens).
      for attempt in $(seq 1 12); do
        if task=$(aws ecs run-task --region "$REGION" --cluster "$CLUSTER" --task-definition "$TASK_DEFINITION" --count 1 \
          --capacity-provider-strategy capacityProvider=FARGATE,weight=1 --started-by first-admin \
          --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SECURITY_GROUP],assignPublicIp=DISABLED}" \
          --overrides "$overrides" --query 'tasks[0].taskArn' --output text 2>run-task.err); then break; fi
        if ! grep -q 'unable to assume the role' run-task.err || [[ $attempt == 12 ]]; then cat run-task.err >&2; exit 1; fi
        echo "Execution role not usable yet (attempt $attempt); retrying in 10s."
        sleep 10
      done
      [[ "$task" == arn:* ]] || { echo "The grant task did not start." >&2; exit 1; }
      echo "Started $task"
      aws ecs wait tasks-stopped --region "$REGION" --cluster "$CLUSTER" --tasks "$task"
      code=$(aws ecs describe-tasks --region "$REGION" --cluster "$CLUSTER" --tasks "$task" \
        --query 'tasks[0].containers[?name==`grant`].exitCode | [0]' --output text)
      stopped=$(aws ecs describe-tasks --region "$REGION" --cluster "$CLUSTER" --tasks "$task" --query 'tasks[0].stoppedReason' --output text)
      # The script prints only safe outcome codes (no credentials, no personal data).
      aws logs get-log-events --region "$REGION" --log-group-name "$LOG_GROUP" --log-stream-name "grant/grant/$${task##*/}" \
        --start-from-head --query 'events[].message' --output text || true
      if [[ "$code" != "0" ]]; then echo "Grant task failed (exit code $code; $stopped)." >&2; exit 1; fi
    EOT
  }
}

output "issuer" { value = local.issuer }
output "task_definition_json" { value = aws_ecs_task_definition.grant.container_definitions }
