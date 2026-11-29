# Deployment and rollback

The deployment flow, configuration, cost and troubleshooting are in
[Deploy to AWS](../DEPLOYMENT.md); design decisions are in
[ADR-036](../adr/ADR-036-terraform-only-minimal-aws.md).

Release controls:

- Images are tagged with the full commit SHA in immutable ECR repositories and
  task definitions are pinned to the image digest behind that tag.
- Each service apply waits for a steady ECS deployment; the circuit breaker rolls
  back a failed rollout and the workflow fails.
- Owner migrations run before the new application starts. They are forward-only:
  rolling back the image does not roll back the schema, so releases must keep the
  previous application compatible (expand/contract).
- Roll back by re-running **Infra — Deploy Services** (or **Frontend — Build and
  Deploy**) from the earlier commit. ECR keeps the last 10 images per repository;
  UI release prefixes are kept in S3.
- Payment, carrier and messaging side effects that were in flight during a
  rollback stay `UNKNOWN` and are reconciled against the provider, never retried
  blindly.
