output "service_name" { value = aws_ecs_service.service.name }
output "task_definition_arn" { value = aws_ecs_task_definition.service.arn }
output "task_role_arn" { value = aws_iam_role.task.arn }
output "private_url" { value = "http://${var.name}.${var.platform.namespace_name}:${var.port}" }
output "task_definition_json" { value = jsonencode(local.container_definitions) }
output "routes" { value = { for route in var.routes : tostring(route.priority) => route } }
