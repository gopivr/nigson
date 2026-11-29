# ADR-036: Terraform-only deployment on a minimal AWS footprint

Status: User-directed, 29 November 2026. Supersedes the deployment mechanics of
ADR-035 (first-account bootstrap and the Python pipeline); owner boundaries are
unchanged.

## Context

The first-account pipeline used Python orchestration for bootstrap, runtime setup,
migrations, release selection, rollback, frontend publishing and teardown. Its
infrastructure (three ALBs, two WAF ACLs, interface endpoints, NAT gateway,
two RDS instances, on-demand 1 vCPU/2 GB tasks) cost several hundred dollars a
month for staging, and the scripted flow had not completed a deployment. The user
asked for Terraform-driven CI/CD with no Python, a foundation root plus one root
per service, and a staging bill as close to $40/month as possible.

## Decision

- Roots: `foundation` and `services/{identity,commerce,experience,integration,frontend}`,
  each with its own S3 state key (native lockfile). Workflows only build images,
  upload the UI and run Terraform.
- Setup steps become containers: owner migrations are init containers in each
  owner task; database bootstrap is an init container and realm provisioning a
  sidecar in the identity task. ECS `dependsOn` replaces orchestration.
- Generated credentials are SSM SecureStrings written with write-only attributes,
  so values never enter state or plans. The BFF session key is created with KMS
  `GenerateDataKeyWithoutPlaintext` via one Terraform-run CLI call.
- Cost: one shared internet-facing ALB with host/path rules; one NAT instance
  (also a stable egress IP); one db.t4g.micro instance holding the owner schemas
  and a separate `keycloak` database; Fargate Spot; no WAF, no interface
  endpoints, no Container Insights; 7-day logs; a small alarm set.
- Isolation kept: owners keep separate schemas, roles and SQL; Integration has no
  ALB route; tasks have no public IPs; the Keycloak admin host accepts only the NAT
  egress IP and listed operator CIDRs; `/internal*` is denied at the ALB.

## Consequences

- Always-on staging is about $75/month (about $55–60 with nightly shutdown). The
  ALB and its public IPs are roughly $26 of that. Reaching $40 would need a
  pay-per-request ingress such as API Gateway HTTP API, which AGENTS.md currently
  excludes ("no gateways") and would need its own ADR, plus Keycloak target-TLS
  changes because API Gateway verifies backend certificates.
- Single-AZ database and NAT instance, one Keycloak replica and Spot interruptions
  mean staging is not highly available. Production needs `protect_data = true`,
  Multi-AZ RDS, on-demand capacity, two Keycloak replicas and WAF re-evaluated.
- Folding Keycloak's dedicated RDS instance into the shared one trades vendor-database
  isolation for cost; Keycloak still has its own database and login role.
- Image vulnerability gating is reduced to ECR basic scan-on-push without a
  blocking gate; SBOM/provenance attestations are no longer produced.
- Real AWS qualification (apply, DNS delegation, rollout, realm provisioning,
  restore) remains NOT_RUN until the workflows run against the account.
