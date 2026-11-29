# Terraform

- `aws/`: the AWS deployment. `aws/foundation` provisions the shared platform and
  `aws/services/<name>` provisions each service's Fargate runtime; see
  [Deploy to AWS](../../docs/DEPLOYMENT.md). `aws/database` only renders the owner
  bootstrap SQL used by local database checks.
- `ovh/`: separate OVH Public Cloud configuration, state and credentials. See `ovh/README.md`.

Offline checks for the AWS roots (no credentials): `make infra-check`.
