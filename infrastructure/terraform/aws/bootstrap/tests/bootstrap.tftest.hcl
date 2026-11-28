mock_provider "aws" {}
mock_provider "aws" {
  alias = "policy_chunks"
  override_during = plan
  mock_resource "aws_iam_policy" {
    defaults = { arn = "arn:aws:iam::123456789012:policy/mock-runtime-policy" }
  }
}
variables {
  expected_account_id = "123456789012"
  region              = "eu-west-1"
  domain_name         = "nigson.com"
}
run "stage_bootstrap_has_no_resource_prerequisites" {
  command = plan
  assert {
    condition     = aws_route53_zone.environment.name == "stage.nigson.com"
    error_message = "Stage must use a delegated subdomain, preserving existing apex/email DNS."
  }
  assert {
    condition     = aws_s3_bucket_public_access_block.state.block_public_acls && aws_s3_bucket_public_access_block.state.block_public_policy && aws_s3_bucket_public_access_block.state.ignore_public_acls && aws_s3_bucket_public_access_block.state.restrict_public_buckets
    error_message = "Terraform state must not be public."
  }
  assert {
    condition     = aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled" && alltrue([for rule in aws_s3_bucket_server_side_encryption_configuration.state.rule : alltrue([for encryption in rule.apply_server_side_encryption_by_default : encryption.sse_algorithm == "AES256"])])
    error_message = "State requires encryption and version recovery."
  }
}
run "invalid_account_is_refused" {
  command = plan
  variables { expected_account_id = "not-an-account" }
  expect_failures = [var.expected_account_id]
}

run "github_publisher_is_environment_scoped" {
  command = plan
  override_resource {
    target          = aws_iam_openid_connect_provider.github[0]
    override_during = plan
    values          = { arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com" }
  }
  variables {
    github_repository_id = "12345"
    github_owner_id      = "67890"
  }
  assert {
    condition     = aws_iam_role.github_publish.name == "nigson-stage-github-publish"
    error_message = "Workflow role discovery must match the bootstrap-managed name."
  }
  assert {
    condition     = aws_iam_openid_connect_provider.github[0].url == "https://token.actions.githubusercontent.com" && aws_iam_openid_connect_provider.github[0].client_id_list == toset(["sts.amazonaws.com"])
    error_message = "Trust only the GitHub issuer and STS audience."
  }
  assert {
    condition     = jsondecode(aws_iam_role.github_publish.assume_role_policy).Statement[0].Action == "sts:AssumeRoleWithWebIdentity" && jsondecode(aws_iam_role.github_publish.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == ["repo:gopivr/nigson:environment:stage", "repo:gopivr@67890/nigson@12345:environment:stage"]
    error_message = "Trust must bind both supported GitHub subject formats to this repository and stage environment."
  }
  assert {
    condition     = jsondecode(aws_iam_role.github_publish.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] == "sts.amazonaws.com"
    error_message = "Audience must be validated."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.github_publish.policy).Statement[0].Action == ["ecr:GetAuthorizationToken"] && jsondecode(aws_iam_role_policy.github_publish.policy).Statement[0].Resource == "*"
    error_message = "Only registry authentication may use wildcard resources."
  }
  assert {
    condition     = toset(jsondecode(aws_iam_role_policy.github_publish.policy).Statement[1].Resource) == toset([for service in ["commerce", "experience", "integration", "identity", "ai"] : "arn:aws:ecr:eu-west-1:123456789012:repository/nigson/stage/${service}"])
    error_message = "Publishing access must not cross repository, account, region or environment boundaries."
  }
  assert {
    condition     = toset(jsondecode(aws_iam_role_policy.github_publish.policy).Statement[1].Action) == toset(["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:DescribeImages", "ecr:DescribeImageScanFindings"])
    error_message = "Publisher must have only push/pull and scan-read permissions, never IAM, ECS, secrets, Terraform or ECR deletion."
  }
}
run "shared_oidc_provider_is_reused_without_ownership" {
  command = plan
  variables {
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition     = length(aws_iam_openid_connect_provider.github) == 0 && jsondecode(aws_iam_role.github_publish.assume_role_policy).Statement[0].Principal.Federated == var.github_oidc_provider_arn
    error_message = "A shared issuer must be reused, without creating or taking ownership of it."
  }
}
run "cross_account_oidc_is_refused" {
  command = plan
  variables {
    github_oidc_provider_arn = "arn:aws:iam::999999999999:oidc-provider/token.actions.githubusercontent.com"
  }
  expect_failures = [var.github_oidc_provider_arn]
}
run "wildcard_repository_is_refused" {
  command = plan
  variables { github_repository = "gopivr/*" }
  expect_failures = [var.github_repository]
}
run "partial_immutable_subject_ids_are_refused" {
  command = plan
  variables { github_repository_id = "12345" }
  expect_failures = [var.github_repository_id]
}

run "github_deployer_is_scoped_to_existing_environment_services" {
  command = plan
  variables {
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition     = aws_iam_role.github_deploy.name == "nigson-stage-github-deploy" && aws_iam_role.github_deploy.assume_role_policy == aws_iam_role.github_publish.assume_role_policy
    error_message = "Deploy role must have the same environment-scoped OIDC trust as publishing, with a separate identity."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[0].Action == ["ecs:DescribeTasks"] && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[0].Resource == "arn:aws:ecs:eu-west-1:123456789012:task/nigson-stage/*" && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[0].Condition.ArnEquals["ecs:cluster"] == "arn:aws:ecs:eu-west-1:123456789012:cluster/nigson-stage"
    error_message = "Migration receipt inspection must stay within this environment's cluster."
  }
  assert {
    condition     = toset(jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[1].Resource) == toset([for service in ["commerce", "experience", "integration", "identity", "ai"] : "arn:aws:ecs:eu-west-1:123456789012:service/nigson-stage/nigson-stage-${service}"])
    error_message = "Service inspection must stay within the backend environment."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[2].Action == ["ecs:DescribeTaskDefinition"] && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[2].Resource == "*" && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[2].Condition.StringEquals["aws:RequestedRegion"] == "eu-west-1"
    error_message = "The ECS task-definition read API requires wildcard resources but must remain region-scoped and read-only."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[3].Action == ["ecs:UpdateService"] && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[3].Resource == jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[1].Resource && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[3].Condition.ArnEquals["ecs:cluster"] == "arn:aws:ecs:eu-west-1:123456789012:cluster/nigson-stage" && toset(jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[3].Condition.ArnLike["ecs:task-definition"]) == toset([for service in ["commerce", "experience", "integration", "identity", "ai"] : "arn:aws:ecs:eu-west-1:123456789012:task-definition/nigson-stage-${service}:*"])
    error_message = "Deploy and rollback must stay within existing environment services and their task-definition families."
  }
  assert {
    condition     = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[4].Action == ["iam:PassRole"] && toset(jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[4].Resource) == toset(concat(flatten([for service in ["commerce", "experience", "integration", "identity", "ai"] : ["arn:aws:iam::123456789012:role/nigson-stage-${service}-task", "arn:aws:iam::123456789012:role/nigson-stage-${service}-execution"]]), flatten([for service in ["commerce", "experience", "integration", "ai"] : ["arn:aws:iam::123456789012:role/nigson-stage-${service}-migration-task", "arn:aws:iam::123456789012:role/nigson-stage-${service}-migration-execution"]]))) && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[4].Condition.StringEquals["iam:PassedToService"] == "ecs-tasks.amazonaws.com"
    error_message = "Only this environment's app execution/task roles may be passed to ECS tasks."
  }
  assert {
    condition     = toset(flatten([for statement in jsondecode(aws_iam_role_policy.github_deploy.policy).Statement : statement.Action])) == toset(["ecs:DescribeTasks", "ecs:DescribeServices", "ecs:DescribeTaskDefinition", "ecs:UpdateService", "iam:PassRole", "ecs:RegisterTaskDefinition", "ecs:RunTask", "ecs:TagResource", "ecr:DescribeImages", "ecr:DescribeImageScanFindings", "ec2:DescribeSubnets", "ec2:DescribeSecurityGroups"])
    error_message = "Deployer must not publish/delete images, create services, provision infrastructure or read secrets."
  }
  assert {
    condition = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[5].Condition.StringEquals["aws:RequestTag/Environment"] == "stage" && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[5].Condition.StringEquals["aws:RequestTag/Application"] == "nigson" && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[5].Condition["ForAllValues:StringEquals"]["ecs:compute-compatibility"] == ["FARGATE"] && alltrue([for arn in jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[5].Resource : startswith(arn, "arn:aws:ecs:eu-west-1:123456789012:task-definition/nigson-stage-")])
    error_message = "Registration must retain environment/application tags, Fargate compatibility and named task-family scope."
  }
  assert {
    condition = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[6].Action == ["ecs:RunTask"] && toset(jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[6].Resource) == toset([for owner in ["commerce", "experience", "integration", "ai"] : "arn:aws:ecs:eu-west-1:123456789012:task-definition/nigson-stage-${owner}-migration-BP*:*"]) && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[6].Condition.ArnEquals["ecs:cluster"] == "arn:aws:ecs:eu-west-1:123456789012:cluster/nigson-stage"
    error_message = "Only owner migrations may be launched, in the selected environment cluster."
  }
  assert {
    condition = jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[7].Condition.StringEquals["ecs:CreateAction"] == ["RegisterTaskDefinition", "RunTask"] && jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[9].Condition.StringEquals["aws:RequestedRegion"] == "eu-west-1" && alltrue([for arn in jsondecode(aws_iam_role_policy.github_deploy.policy).Statement[8].Resource : startswith(arn, "arn:aws:ecr:eu-west-1:123456789012:repository/nigson/stage/")])
    error_message = "Tags are creation-only; scan and network discovery must remain environment/region scoped."
  }

}
run "production_deployer_does_not_share_staging_scope" {
  command = plan
  variables {
    environment              = "prod"
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition     = aws_iam_role.github_deploy.name == "nigson-prod-github-deploy" && jsondecode(aws_iam_role.github_deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == ["repo:gopivr/nigson:environment:prod"] && !strcontains(aws_iam_role_policy.github_deploy.policy, "nigson-stage")
    error_message = "Production must use its own role, trust subject and resource scope."
  }
}

run "runtime_policy_chunks_preserve_statements_and_aws_limits" {
  command = plan
  override_resource {
    target = aws_s3_bucket.state
    override_during = plan
    values = { arn = "arn:aws:s3:::nigson-123456789012-eu-west-1-terraform-state" }
  }
  override_resource {
    target = aws_iam_policy.runtime_task_boundary
    override_during = plan
    values = { arn = "arn:aws:iam::123456789012:policy/nigson-stage-runtime-task-boundary" }
  }
  providers = { aws = aws.policy_chunks }
  variables {
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }
  assert {
    condition = one([for statement in local.runtime_setup_statements : statement if try(statement.Sid, "") == "RepairOwnerDatabaseEgress"]).Resource == "arn:aws:ec2:eu-west-1:123456789012:security-group/*" && one([for statement in local.runtime_setup_statements : statement if try(statement.Sid, "") == "RepairOwnerDatabaseEgress"]).Condition.StringEquals["aws:ResourceTag/Environment"] == "stage" && toset(one([for statement in local.runtime_setup_statements : statement if try(statement.Sid, "") == "RepairOwnerDatabaseEgress"]).Condition.StringEquals["aws:ResourceTag/Service"]) == toset(["commerce", "experience", "integration", "ai"])
    error_message = "Database egress creation must stay within tagged owner groups in this environment/account/region."
  }
  assert {
    condition = one([for statement in local.runtime_setup_statements : statement if try(statement.Sid, "") == "TagNewDatabaseRule"]).Condition.StringEquals["ec2:CreateAction"] == "AuthorizeSecurityGroupEgress" && one([for statement in local.runtime_setup_statements : statement if try(statement.Sid, "") == "TagNewDatabaseRule"]).Resource == "arn:aws:ec2:eu-west-1:123456789012:security-group-rule/*" && !strcontains(aws_iam_role_policy.github_deploy.policy, "ec2:AuthorizeSecurityGroupEgress") && !strcontains(jsonencode(local.runtime_setup_statements), "ec2:RevokeSecurityGroup")
    error_message = "Only new rules may be tagged; ordinary deployment must not gain network mutation, and runtime setup must not revoke rules."
  }
  assert {
    condition = flatten([for index in range(length(aws_iam_policy.github_runtime_setup)) : [for statement in jsondecode(aws_iam_policy.github_runtime_setup[tostring(index)].policy).Statement : jsonencode(statement)]]) == [for statement in local.runtime_setup_statements : jsonencode(statement)]
    error_message = "Chunking must preserve every heterogeneous IAM statement exactly once and in order."
  }
  assert {
    condition = length(aws_iam_policy.github_runtime_setup) <= 10 && alltrue([for policy in aws_iam_policy.github_runtime_setup : length(policy.policy) <= 6144 && length(jsondecode(policy.policy).Statement) <= 6])
    error_message = "Runtime policies must respect AWS's managed-policy size and role attachment limits."
  }
  assert {
    condition = toset(keys(aws_iam_role_policy_attachment.github_runtime_setup)) == toset(keys(aws_iam_policy.github_runtime_setup))
    error_message = "Every generated runtime policy must be attached to its dedicated setup role."
  }
}
