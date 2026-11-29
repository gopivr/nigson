# Deploy to AWS staging

Use the GitHub repository `gopivr/nigson`. Staging uses `us-east-2`,
https://stage.nigson.com and https://api.stage.nigson.com.

## 1. GitHub settings

In **Settings → Secrets and variables → Actions**, configure:

| Type | Name | Value |
| --- | --- | --- |
| Secret | `AWS_ACCOUNT_ID` | Twelve-digit account ID |
| Secret | `AWS_ACCESS_KEY_ID` | Authorized provisioner's access key ID |
| Secret | `AWS_SECRET_ACCESS_KEY` | Matching secret key |
| Secret | `AWS_SESSION_TOKEN` | Only for temporary credentials |
| Variable | `AWS_REGION` | `us-east-2`; keep the existing infrastructure region |
| Variable | `NIGSON_GOOGLE_RECAPTCHA_SITE_KEY` | Public site key for stage.nigson.com |

The workflows use the `stage` GitHub Environment. Its protection rules and
AWS secrets apply to deployment. Put the public site key in a repository variable
because the build runs outside that environment. No cross-repository GitHub token
is required. Never place AWS keys or the private reCAPTCHA key in frontend code.
The provisioner's IAM permissions and organization policies must allow the resources.

## 2. Create infrastructure

Open **Actions → Backend — AWS Infrastructure → Run workflow**, select `main`:

1. Choose **bootstrap**. This creates the state bucket and staging DNS zone.
   Bootstrap also creates the GitHub OIDC provider and
   `nigson-stage-github-publish` and `nigson-stage-github-deploy` roles.
2. In Squarespace DNS custom records, add the four NS records shown in the run
   summary with host **stage**. Keep the root domain nameservers unchanged.
3. Wait for DNS propagation, then run the same workflow with **plan**.
4. Review the plan and run it with **apply**.

Terraform provisions the VPC, security groups, certificates, load balancers and
other platform resources. Application activation is a separate step.
State remains in the existing account/region-specific bucket at:

- `nigson/bootstrap/stage/terraform.tfstate`
- `nigson/first-account/stage/terraform.tfstate`

Do not point the legacy environment roots at this first-account installation.
See [first-account infrastructure](../infrastructure/terraform/aws/first-account/README.md)
for configuration and [application deployment](runbooks/deploy.md) for runtime activation.

## 3. Publish the UI

Merge UI changes to `main`, then manually run **Actions → Frontend — Build and Deploy Staging**
on the default branch. Pushes do not start this workflow. Pull requests test/build
without deploying.

The workflow tests and builds the shell and all remotes, seals a static artifact,
then publishes it to an immutable S3 prefix. It updates only the managed
CloudFront static origin path through Terraform and verifies the deployed files
over HTTPS. It preserves backend configuration from the applied state snapshot.
Disable the old standalone UI repository's deployment workflow to avoid competing
releases. Production is not deployed by the staging UI workflow.

## Troubleshooting

- **Missing deployment_configuration:** run infrastructure **plan**, review it,
  then **apply** once from the updated default branch; rerun the failed UI deploy
  job. **bootstrap** alone does not record the platform output. If runtime tasks
  are already active, preserve their complete inputs using the runtime deployment
  procedure; the foundation workflow refuses runtime changes.
- **AccessDenied with explicit SCP deny:** the AWS organization policy must be
  corrected by its administrator. IAM allow permissions cannot override it.
- **Certificate pending:** check the Squarespace `stage` NS delegation.
- **Attestation is not supported for the docker driver:** use the latest
  **Backend — Build and Publish Images** workflow. It creates a `docker-container`
  Buildx builder and selects it explicitly for publication, retaining SBOM and
  provenance. Start a new manual run after the fix is on `main`; an old failed
  run retains its old workflow revision.
- **Timed out waiting for ECR scan:** the publisher resolves the immutable image
  index to the requested Linux platform and scans that image digest. Attestation
  manifests are excluded. The summary records both published and scanned digests.
  It reports permanent AWS scan errors immediately; a remaining timeout includes
  the last status. Check registry scan filters and the named digest in ECR.
  HIGH/CRITICAL findings still block publication. No new IAM permissions are needed.
- **Image has HIGH/CRITICAL findings:** scanning succeeded and blocked the image.
  Download `backend-image-scan-findings-…` from the workflow run's artifacts. It
  contains CVE IDs and package versions; enhanced scans may include fixed versions.
  Use those findings to update affected base-image pins or application dependencies,
  rebuild under a new commit tag and rescan. Do not bypass the gate or overwrite
  existing immutable tags. The Java container security pins are documented in
  [Dependency versions](DEPENDENCY_LOCK.md#production-java-container-security-pins).
  Basic-scan findings may require the linked vendor
  advisory to identify the patched package version.
- **Missing public site key:** set the repository variable before rerunning build.
- **Backend starts with `PROBLEM_TYPE_BASE_REQUIRED`:** runtime setup derives
  `NIGSON_PROBLEM_TYPE_BASE` from the environment API host. Redeploy the latest
  release; deployment repairs task templates registered before this setting existed.
- **Release plan changes CloudFront settings beyond the static release path:** the
  guard now prints changed field paths without their values. Review those fields
  in the Terraform resource diff. A single changed distribution can include
  several changed settings. The guard treats empty/null optional origin fields
  equivalently for AWS provider 6.15; configured OACs, headers, IP types, timeouts,
  backend paths and TLS/WAF settings remain protected.
  Share the field paths for diagnosis; do not upload
  the full state or plan JSON. The targeting warning alone does not cause this error.
- **Unexpected Terraform changes:** reconcile the infrastructure plan before retrying;
  do not bypass the UI release guard or change the state key/account/region.

Rollback a UI change by reverting it on `main`, then manually running the frontend
workflow to deploy the resulting new release. Existing immutable release objects are retained.

## Other retained workflows

| Workflow | Purpose |
| --- | --- |
| `backend-infrastructure-validate.yml` | Offline validation of first-account Terraform and helpers |
| `backend-images-publish.yml` | Publish immutable backend images; requires configured OIDC role |
| `backend-deploy.yml` | Deploy latest successful environment image release; requires runtime setup |

Backend image publishing and deployment require the configured application
release roles and manifests. They are not prerequisites for publishing the static
staging UI. Infrastructure planning uses **Backend — AWS Infrastructure → plan**.

## Publish backend images

After merging these changes, run **Backend — AWS Infrastructure → bootstrap**
once, even if the infrastructure already exists. This updates the existing
bootstrap state and adds the GitHub publishing identity; it does not activate
application services. The provisioning identity needs IAM OIDC-provider/role and
inline-policy management permissions. Organization SCPs still apply.

Then run **Backend — Build and Publish Images** on `main`, choose `stage`,
`amd64` for the current first-account X86_64 task definitions, and product phase
`1`. Platform/ECR provisioning must already have completed. The workflow uses
`AWS_REGION` and `AWS_ACCOUNT_ID` from the existing settings (or the optional
`AWS_EXPECTED_ACCOUNT_ID` variable), resolves the bootstrap-managed role ARN and
assumes it through OIDC. No `AWS_PUBLISH_ROLE_ARN` variable or stored publisher
access keys are needed. Image publication does not deploy applications.

Trust is restricted to the exact repository and GitHub Environment. Configure the
`stage` Environment's deployment branch restriction to `main`; the publishing
workflow also rejects non-default branches. Bootstrap records GitHub repository
and owner IDs to support GitHub's immutable OIDC subject format as well as the
legacy named format. The role can push/pull and read scans only in the five
named environment ECR repositories; it cannot deploy ECS, manage IAM, read
Secrets Manager or delete ECR images.

If the account already has a GitHub OIDC provider owned elsewhere, set optional
`GITHUB_OIDC_PROVIDER_ARN` to its ARN **before the initial role bootstrap**. This
reuses it without taking ownership. Do not toggle this setting after bootstrap
has created its own provider; that would propose an ownership/resource change.
When sharing an account across stage/prod roots, reuse the existing provider in
the second root. Provision each environment's role in its own bootstrap state.

## Deploy backend releases

The same **bootstrap** run also creates `nigson-stage-github-deploy`.
**Backend — Deploy Release** resolves its ARN automatically using the selected
environment and account, then assumes it through GitHub OIDC. You do not need
`AWS_DEPLOY_ROLE_ARN`. The workflow accepts the existing `AWS_ACCOUNT_ID` secret
or optional environment-specific `AWS_EXPECTED_ACCOUNT_ID` variable and runs
only from the default branch.

1. Run **Backend — Build and Publish Images** for the target environment. A complete release artifact is published only after every required image passes scanning.
2. Run **Backend — Deploy Release** and select **stage** or **prod**. No manifest paths or image digests are required.
3. Check the job and its `backend-deployment-…` artifact for migration, rollout and rollback results.

Deploy selects the newest successful default-branch image publication with a complete
release artifact for that environment. It pins the artifact ID, verifies its provenance,
rechecks ECR scans, registers immutable task revisions, runs owner migrations, then
updates identity and application services. Failed application rollouts restore the
captured running revisions. Identity schema upgrades require a compatibility review
before rollback; failed or uncertain migrations stop deployment.

Run **bootstrap** once after adopting this workflow to refresh deployment-role
permissions. The role is restricted to the environment's task families, migration
launches, services and required task/execution roles. It cannot create services,
change Terraform, administer IAM, read secrets or publish/delete images.

First-time runtime setup is still required: provision and activate services, populate
real secrets, register approved task templates and configure migration networking.
The foundation-only bootstrap leaves applications inactive; deployment checks this
before making changes. Terraform retains service configuration ownership while the
release workflow owns the deployed task revision. Configuration updates use the latest
registered family template on the next release. See [backend release operations](runbooks/deploy.md).

### First backend deployment

Run **Backend — AWS Infrastructure → bootstrap** on the current default branch.
It creates/updates the base infrastructure and publishes the complete scan-qualified
image set. Initial DNS delegation must be completed before certificate validation
and the platform apply can finish. Image publication can also be run independently
with **Backend — Build and Publish Images**.

Then run **Backend — Deploy Release** and select `stage`. It detects whether
application services exist. On first deployment it assumes the bootstrap-managed
OIDC setup role and reads the existing Terraform state to derive runtime settings;
no separate runtime configuration file is required. It provisions task definitions,
seeds only missing internal credentials, runs private database provisioning and
owner migrations, bootstraps Keycloak and its realm, then activates services after
health checks. Subsequent deployments use the limited OIDC release role.

**Backend — AWS Infrastructure → runtime-plan/runtime-apply** remains available
for an explicit first-setup preview/apply. These actions also derive settings from
state and do not accept a runtime configuration file. Real external provider
credentials and approved provider policies are not generated by setup.

All new publications use receipt schema 2 and an immutable artifact named
`backend-release-v2-<environment>-<commit>-<attempt>`. The cohort includes commerce,
experience, integration, identity, migration and operations images; phase 5 also
includes AI. Every image must pass the scan gate before the artifact is uploaded.
Runtime/deploy workflows select only these operations-ready artifacts, from the
latest successful matching-environment publication on the default branch.

If setup reports **Publish a new complete image release including the scan-qualified
operations image**, it selected a pre-operations publication. For example,
`1ea5ab19` did not build that image. Start a **new** Build and Publish Images run
from the updated default branch, wait for the entire run and artifact upload to
succeed, then start a **new** runtime/deploy run. Rerunning an old failed publication
uses that run's old workflow; rebuilding only the application images is insufficient.
Do not bypass the operations scan or use an unversioned image tag.

The sanitized deployment artifact retains task ARNs, outcomes and any `UNKNOWN`
side effects. Inspect ECS, CloudWatch and database changelogs before retrying an
uncertain launch or migration. Raw state, task payloads and secret values are not
uploaded. Partial identity activation must resume compatible images; no automatic
schema rollback or credential rotation is performed.

### Identity TLS is provisioned automatically

The regional ACM certificate covers `api.stage.nigson.com`, `auth.stage.nigson.com`
and `identity-admin.stage.nigson.com`. Terraform attaches it to the HTTPS listeners;
ACM handles public certificate renewal. Do not request a second exportable public
certificate for Keycloak or copy an ACM private key into Secrets Manager.

The first-account identity tasks use `generated` target TLS. Each task generates a
private RSA PKCS12 keystore at startup in its private writable data volume, with a
random password and owner-only file permissions. Replacement/restart generates a
new key. The self-signed target certificate has a ten-year validity and is never
served directly to browsers. The ALBs continue using HTTPS on ports 8443/9000 to
reach Keycloak, with task ingress restricted to the existing security groups.
ALBs do not validate target certificate trust; public identity comes from the ACM
listener certificate. No key is stored in Terraform state, the image or workflow artifacts.

You no longer need values in `nigson/stage/identity/tls_key` or `tls_certificate`.
Existing secret containers are retained to avoid destructive infrastructure changes,
but generated-mode tasks neither read them nor receive permission to read them.
The Keycloak database password and regional database CA secret remain required.
Legacy environment roots keep their explicit secret-PEM mode for compatibility.

To adopt this change, publish a new identity image using **Build and Publish Images**
and provision the updated first-account task configuration with that digest. Existing
task templates need the new `NIGSON_IDENTITY_TLS_MODE=generated` setting and reduced
secret references; publishing a new image alone does not change their configuration.
This addresses TLS provisioning; database/realm setup and first runtime activation
remain separate prerequisites.

References: [AWS ALB HTTPS target behavior](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-target-groups.html)
and [Keycloak keystore configuration](https://www.keycloak.org/server/enabletls).

### Missing owner database egress during first setup

For `aws_vpc_security_group_egress_rule.owner_database["commerce"]` (and the
other active owners), an `actions: create` plan now qualifies for a narrowly
validated repair. Setup checks the existing owner and database group IDs, ARNs,
tags and shared VPC in the Terraform plan, and permits only TCP 5432 between those
groups. No public CIDR, prefix list, unrelated destination, rule update, replacement
or deletion is accepted. Missing/unknown bindings still require foundation reconciliation.

After merging this fix, a new **runtime-plan**, then **runtime-apply**, can create
that verified missing rule without a separate foundation apply. If using the
OIDC **Backend — Deploy Release** first-setup path, run **bootstrap** once to install
the setup role's new creation-only permission. Ordinary releases gain no network
write permissions. Rule tagging is allowed only during egress-rule creation.

Other root network changes continue to require **Backend — AWS Infrastructure →
apply** and review. Application/ALB and migration-task groups use standalone
outbound rules; do not add inline `egress = []` to them, as it can erase those
rules on a later apply. The database-only group retains its empty outbound policy.

See the [AWS provider rule-ownership guidance](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/security_group).

### RDS parameter groups repeatedly change the SSL apply method

If a plan shows `rds.force_ssl` staying at `1` while its `apply_method` changes
from `pending-reboot` to `immediate`, the configuration is conflicting with AWS's
recorded default. Both commerce and identity parameter groups explicitly retain
`pending-reboot`. Forced TLS stays enabled; no database reboot step is added.
After merging this fix, start a new runtime-plan on the updated default branch.
A container image rebuild is not needed for this Terraform-only change.

The [provider documents this perpetual-diff behavior](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/db_parameter_group).
If other changes remain, setup reports all blockers in one error and records a
sanitized `blocked_plan` in the deployment outcome artifact. It includes changed
attribute names and safe TLS/logging parameter differences, not raw plans or secret
values. Runtime setup continues to reject actual RDS parameter or instance changes;
review those through the foundation plan/apply workflow.

### Terraform fails with only “see the preceding tool output”

Runtime setup captures Terraform output to keep plans and state private. Captured
failures now report the operation, exit code, recognized error categories and
Terraform source locations. Runtime apply uses Terraform’s JSON diagnostic stream,
including source locations for provider errors. Recognized categories include ECS
client errors, provider consistency failures, timeouts and state persistence errors.
Raw provider messages, code snippets and values remain
withheld. An unrecognized error reports that no safe diagnostic was found.

Start a new workflow run from the updated branch; rerunning an older run uses its
original code. Share the resulting diagnostic line when investigating a failure.
This reporting change does not repair an underlying infrastructure error or change
runtime permissions.

### Runtime plan blocks ECS task definition replacements

Task definition changes register immutable ECS revisions. Known setup, migration,
identity and application templates use `create_before_destroy` and `skip_destroy`
to retain revisions. Runtime setup accepts only creation-first replacements of
these exact templates with retention enabled. Delete-only changes, deletion-first
replacements, imports, moves and unrelated resource replacements remain blocked.

After merging, start a new **runtime-plan** from the updated branch, review it,
then run **runtime-apply**. No image rebuild is needed for this guard/lifecycle fix.

After a failed apply, start with a fresh **runtime-plan**: Terraform may already
have completed part of the apply. A `create/delete` summary describes the plan;
it does not identify the failed resource. Use the subsequent diagnostic category
and source location to investigate before approving another apply. Never upload
raw state, saved plans or local recovery state as diagnostic artifacts.

### Runtime plan blocks a delete-only task revision after a failed apply

A failed creation-first replacement can leave an old, deposed revision in state.
Runtime setup permits cleanup only for an exact known runtime template when the
old state already has `skip_destroy = true`, the plan marks it as deposed, and a
different retained revision of the same family/account/region remains in planned
values. The AWS provider then removes the old state entry without deregistering
the ECS revision. No deregistration permission or manual state edit is needed.

If these checks cannot be verified, deletion stays blocked. The diagnostic includes
`deposed revision` and `retention enabled before` flags; share those flags when
investigating rather than uploading state. Start a new runtime-plan on the updated
branch and review it before runtime-apply. No image rebuild is required.

A new survivor revision may have an unknown ARN until apply. Cleanup also accepts
an explicit pending task registration with retention enabled, the same family,
and matching staging account/region from the planned configuration. It does not
require that AWS has assigned the new ARN during plan. If cleanup is rejected,
the error reports safe survivor/registration flags instead of task payloads.

### Provider produced inconsistent final plan

The plan summary immediately above this error does not identify the failed
resource. Runtime apply diagnostics report allowlisted ECS resource addresses and
the inconsistent top-level attribute (for example, `container_definitions` or
`volume`), while withholding old/new values. Use those details to investigate
before changing the provider version or task configuration. After a partial apply,
start with a fresh runtime-plan; do not reuse the previous saved plan.

### Identity bootstrap container definition changes during apply

If the consistency error identifies
`module.identity.aws_ecs_task_definition.bootstrap[0]` and `container_definitions`,
the bootstrap template must not decode the permanent identity task's
provider-normalized JSON. Both tasks now encode a shared configuration object;
bootstrap overrides only its command and sorted bootstrap secret references.
This keeps provider normalization from changing a downstream task's input.

Merge the fix, start a new runtime-plan, review it, then run runtime-apply.
No image rebuild, provider upgrade or manual state edit is required by this fix.

### ECS run-task fails before launch with REQUEST_FAILED

The AWS CLI uses `--disable-execute-command` to disable ECS Exec; it does not
accept `--no-enable-execute-command`. The deployment wrapper now uses the correct
flag for setup and identity bootstrap task launches. CLI argument/validation errors
are reported with fixed diagnostic categories rather than raw arguments.

After merging, start a fresh runtime-plan, review it, then runtime-apply. No image
rebuild or IAM permission change is required for this correction.

### Database setup task stops without an exit code

A stopped ECS task may have no container exit code when startup fails (for
example, secret retrieval, image pull, logging or network initialization). Runtime
setup records the task ARN and sanitized stop categories in `deployment.json`.
`TaskFailedToStart` is recorded as `FAILED_TO_START`; other missing exit outcomes
remain `UNKNOWN`. Neither outcome starts subsequent setup steps or automatic retries.

In AWS Console, open **ECS → Clusters → nigson-stage → Tasks**, filter for stopped
tasks and open the database setup task from the receipt. Inspect **Stopped reason**
and the `runtime-setup` container **Reason**. Share those messages with sensitive
values removed. Container logs may be absent if the container never started.
Correct the reported startup cause before running setup again.

### Private image pull times out before database setup starts

ECR authorization/registry calls use private interface endpoints, but image layers
are downloaded from S3. Foundation provisions the S3 gateway endpoint and HTTPS
egress to its regional prefix list for application, identity and migration/setup
security groups. HTTPS access to the VPC CIDR alone does not cover S3 layer traffic.
The rules do not enable general internet egress or require public task addresses.

After merging this change:

1. Run **Backend — AWS Infrastructure → plan**, review the `image_layers` security
   group rules, then run **apply**. Runtime setup deliberately refuses foundation
   network changes.
2. Start a new **runtime-plan**, review it, then **runtime-apply**. No image rebuild
   is required. The previously failed container never started; retain its receipt.
3. If the image pull still times out, inspect the complete stopped reason for the
   destination (ECR registry or S3 layer), VPC endpoint status/private DNS and the
   application subnet route table's S3 gateway route before making further changes.

See [AWS ECR endpoint requirements](https://docs.aws.amazon.com/AmazonECR/latest/userguide/vpc-endpoints.html).

### Foundation apply is blocked by task revisions during image-pull recovery

After a partial runtime installation, a full foundation plan can include task
revisions even though runtime settings are preserved from state. If missing
`image_layers` rules coexist with runtime changes, foundation generates a separate
targeted recovery plan. It permits only creation of HTTPS egress rules bound to
existing workload security groups and the existing S3 gateway prefix list. Any
other mutation in that recovery plan is rejected; the original full plan is never
applied. Destructive foundation changes prevent entering this recovery path.

Run infrastructure **plan**, review the recovery plan, then infrastructure
**apply** from the updated branch. Resume runtime-plan/runtime-apply afterward.
Recovery does not claim full foundation reconciliation; review a full foundation
plan again after runtime installation is complete. Targeting is restricted to
this partial-installation recovery, not used for ordinary foundation applies.

### Database setup exits with a nonzero status

Open `/nigson/stage/commerce` in CloudWatch Logs and the stream
`database-setup/runtime-setup/<task-id>` printed by the workflow. The deployment
receipt records the exit code and exact log location. Do not retry database setup
blindly: an earlier database transaction may already have completed.

The operations image reports fixed `RUNTIME_PROVISIONING_FAILED` categories,
setup phase and recognized SQLSTATE codes; it never logs SQL or credentials.
For example, SQLSTATE `42501` means insufficient database privilege, while `28P01`
means authentication failed. Resolve the reported cause rather than granting
broader permissions speculatively. Historical operations images emit a generic
failure only; publish a new scan-qualified backend image release to include the
improved diagnostics, then select that release for setup. If identity is already
activated, the same-release resume guard still applies; do not change releases
without checking compatibility.

## Remove AWS staging infrastructure

**Backend — Destroy AWS Staging** is manual-only and uses the same `stage`
Environment, provisioner credentials and deployment concurrency lock as infrastructure
setup. It targets only this account's Nigson staging platform/bootstrap state keys.
It does not run on commits. No additional GitHub secrets are required; the existing
provisioner must have deletion permissions permitted by your AWS organization.

1. Merge the workflow and script to the default branch. Set `AWS_REGION` to the
   existing deployment region (`us-east-2` for this installation).
2. Run **Backend — Destroy AWS Staging** with action **plan**. Review the resource
   addresses for both stacks. Preview does not disable protections or delete data.
3. To remove staging, start a new run with action **destroy** and confirmation
   `DESTROY nigson-stage <your twelve-digit AWS account ID>`. Existing Environment
   approvals apply. This permanently deletes database data, uploaded files and all
   bucket versions, frontend releases and ECR image artifacts. The destroy run
   refreshes and validates its own plans before applying them.
4. On success, remove the `stage` NS delegation from Squarespace. Do not remove
   the nameservers for the parent `nigson.com` domain.

The script quiesces services, stops one-shot tasks, disables RDS/ALB deletion
protection, empties state-owned buckets/repositories, destroys the platform and
removes retained revisions from the tracked task families. It removes final RDS
snapshots created by this teardown. Bootstrap is last; its backend state is migrated
to a private local workspace, with a recovery checkpoint saved back to the existing
state bucket if bootstrap deletion fails. Only after other deletions succeed are
state bucket versions and the bucket removed. Terraform deployment files and their
normal deletion protections remain unchanged. Generated state/plans are never
published as GitHub artifacts.

KMS keys and Secrets Manager secrets follow their configured deletion waiting
periods, so some AWS entries remain pending deletion after success. Earlier manual
backups, resources outside these states and pre-existing account resources are not
deleted. Unexpected state keys in the backend bucket stop teardown. If deletion
fails, review the failure and remaining state before starting another run; do not
manually erase state or broaden IAM permissions without identifying the cause.

### Setup fails in configuration before either database phase

The non-root operations process needs writable temporary storage for its RDS CA
file. ECS bind mounts default to root-owned mode `0755`; without declared image
volume ownership this can leave `/tmp` unwritable with a read-only root filesystem.
The operations image now declares `/tmp` as a volume owned by UID/GID `10001`, mode
`0700`, and uses it explicitly. CA files remain mode `0600`. The root filesystem
remains read-only and the process remains non-root.

Publish a new scan-qualified backend release containing the updated operations
image, then start fresh runtime-plan/runtime-apply runs. The local regression
exercises private temporary storage with the root filesystem read-only and
networking disabled; database calls are mocked, so it is not live RDS qualification.
If setup fails earlier, fixed filesystem/configuration categories now identify
permissions, read-only storage, space exhaustion and malformed configuration
without printing values or paths.

See [AWS bind mount ownership guidance](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/bind-mounts.html).

### Owner database provisioning reports SQLSTATE 42501

PostgreSQL 18 gives a non-superuser role creator administration rights on new roles,
but not inherited privileges or the ability to `SET ROLE`. Creating a schema or
database for those roles therefore needs explicit ownership access. Bootstrap now
borrows SET/inherited ownership access only for the provisioning administrator and
restores its previous grant afterward. Application/audit roles receive no
administrative privileges; migration roles remain the schema owners. A failed owner
transaction rolls back the temporary grant. Identity provisioning uses the same
helper for its separately hosted database.

Publish a new scan-qualified operations image as part of the backend release,
then start a fresh runtime-plan and runtime-apply. Existing passwords are verified,
not rotated. Real PostgreSQL 18 tests cover non-superuser initial setup, repeat
setup, boundary restrictions, prior grant restoration and rollback. They use an
isolated local database, not RDS; BP5 pgvector installation remains separately
qualified. See [PostgreSQL role-creator grants](https://www.postgresql.org/docs/18/role-attributes.html).

### Owner migration fails before rollout

Open CloudWatch `/nigson/stage/owner-migrations`, then
`commerce/owner-migration/<task-id>` (substitute the reported owner). The deployment
receipt includes the exact log stream, task ARN and exit code. Share the first
exception/SQLSTATE with credentials removed; the workflow summary alone cannot
identify a migration failure. A missing exit code stays UNKNOWN, and no automatic
migration retry or service rollout is performed. Inspect migration state before
retrying because earlier changesets may already have committed.

### Java migration cannot create `/tmp/nigson-rds-ca-*.pem`

`AccessDeniedException` for the temporary CA file occurs before the migration tool
opens its database connection. The Commerce, Experience and Integration runtime
bases now declare `/tmp` as a volume owned by UID/GID `10001` with mode `0700`.
This applies to both migration and application image stages. CA files remain
mode `0600`; containers remain non-root with read-only root filesystems.

Publish a new backend image cohort from the merged fix, then start a fresh
runtime-plan/runtime-apply run. Reusing an old migration image will retain the
permission failure. No database privilege or Terraform network change is required
for this correction. Local verification creates the CA file in an isolated Java
container with no networking, dropped capabilities and a read-only root filesystem;
it does not run migrations against RDS.

### Identity bootstrap cannot create `/tmp/vertx-cache`

An error creating a Vert.x cache folder is a local filesystem permission failure;
it does not establish a credential problem. Keycloak runs as UID `1000`, so its
image declares both `/opt/keycloak/data` and `/tmp` volumes, gives them UID `1000`
ownership, and makes `/tmp` private (`0700`). This supports both offline bootstrap
and normal service startup while retaining a read-only root filesystem.

Publish a new scan-qualified backend cohort containing the rebuilt identity image,
then run fresh runtime-plan/runtime-apply. Do not rotate database/bootstrap secrets
or edit Terraform state for this filesystem correction. The cache-stack warning
printed by nonserver bootstrap is distinct from the fatal cache-folder error.
The exact production image was built and tested locally for cache writes with
networking disabled; live identity bootstrap remains a separate deployment check.

### Identity is stable in ECS but candidate verification fails

The deployment verifies revision, cluster, ACTIVE status, desired/running/pending
counts, a single deployment and COMPLETED rollout after the ECS waiter succeeds.
A failure does not necessarily mean Keycloak crashed: the service may be running
a different revision. The workflow now names failed checks and records validated
expected/observed task ARNs and counts under `service_checks` in `deployment.json`.
Provider event text is excluded from that artifact.

Inspect the service counts and deployment revision in ECS before changing network
or database settings. Deprecation warnings alone do not explain the failed check;
a JGroups broken pipe may accompany a peer stopping and needs deployment context.
The diagnostic improvement is a workflow-script change and needs no image rebuild.

### Identity is healthy on a revision older than the latest family registration

Terraform keeps registering immutable task templates while ECS services retain
their promoted revisions (`ignore_changes = [task_definition]`). A family-latest
lookup is therefore not a valid expected candidate for first runtime activation.
The applied `infrastructure.runtime_task_definitions` output now supplies exact
identity and backend task ARNs. Setup verifies the entire requested cohort against
the selected image release and architecture before promotions, updates services
that use a different revision, and checks health against those exact ARNs. Services
already on the intended revision are not restarted. Ordinary backend deployment
continues to verify its explicitly registered release revisions.

Merge this workflow/Terraform-output fix, then start new runtime-plan/runtime-apply
runs from the updated branch using the same image release for a partially activated
identity environment. No image rebuild, credential rotation or manual task revision
selection is required. The workflow refreshes the output during its template phase.

### Task counts match but rollout completion is still pending

The AWS CLI `services-stable` waiter checks deployment count and running count,
not `rolloutState`. A subsequent read can still show `IN_PROGRESS`. Deployment now
polls that read-only status every 15 seconds for up to 10 minutes while revision, cluster and service identity checks remain satisfied. Task counts
may fluctuate during an IN_PROGRESS deployment; success still requires matching
running counts and no pending tasks. It requires
`COMPLETED`, fails immediately on `FAILED` or candidate/service identity drift, and fails
closed if status is absent or never completes. It never retries a service update
or migration while observing completion. Errors and `service_checks` record the
safe rollout-state label so a timeout can be distinguished from circuit-breaker
failure. See [AWS waiter semantics](https://docs.aws.amazon.com/cli/latest/reference/ecs/wait/services-stable.html).

This script-only fix needs no image rebuild. Start a new run on the updated branch
using the same image release for partial identity activation.

### Commerce exits but its error log contains only OPERATOR_EVENT

The shared JSON encoder suppresses unrecognized library messages and throwable
text to avoid credential/SQL disclosure. Spring's exact `Application run failed`
event now emits `STARTUP_FAILED` with fixed exception categories and up to six
application source-file/line locations. It retains the existing ten-field log
schema. Exception messages, rejected property values, arguments and stack traces
remain excluded. Arbitrary application/request errors cannot enable this path.

Merge the diagnostic change, publish a new backend image release, then deploy it
with **Backend — Deploy Release** when runtime services already exist. Inspect the
new `STARTUP_FAILED` line in `/nigson/stage/commerce` and use the source location to
identify the rejected startup configuration. This changes diagnostics only; it
neither identifies an earlier generic error retrospectively nor relaxes startup
checks, database permissions or rollout gates.

### A failed staging service blocks deployment of its repair image

Normal release preflight refuses overlapping or unhealthy rollouts. For a stopped
staging backend, **Backend — Deploy Release** has optional `recovery_service`
(`none` by default). Select `commerce`, `experience` or `integration` only when
replacing that service's failed initial deployment. Recovery requires the selected
service to be ACTIVE with positive desired count, zero running and pending tasks,
and exactly one matching task-revision deployment in FAILED or IN_PROGRESS state.
It cannot interrupt a service with live/pending tasks, recover identity, bypass
another unhealthy service, or run against production.

Merge the workflow/script fix, then run **Backend — Deploy Release** with environment
`stage` and `recovery_service=commerce` to release the published diagnostic/fix
image. Image qualification, migration gates, private-network checks and candidate
health verification still apply. The recovery choice and prior revision are
recorded in the deployment artifact. If repair fails, the workflow does not
explicitly roll the selected service back to its already unhealthy prior revision;
operator attention is required. Other services retain their existing rollback
behavior. This workflow-only change does not require another image rebuild.

If multiple initial backends have stopped, select
`recovery_service=all-stopped-backends` rather than recovering one while preflight
blocks on another. This explicitly permits recovery of Commerce, Experience and
Integration in the same qualified release. Every unhealthy backend must still
have zero running/pending tasks and exactly one matching failed/in-progress
deployment. Identity and production remain excluded. Preflight reports all
unrecoverable rollout blockers and their safe task counts before registering task
revisions, running migrations or updating any services. Normal deployments keep
`recovery_service=none`.

If a task is replaced after the counts-only waiter returns, the workflow keeps
observing the same IN_PROGRESS candidate within the existing 40-poll bound. It
never starts another rollout or extends that bound for replacement tasks. A
completed rollout still needs the expected running count and zero pending tasks.
When investigating retries, open the newest task's own log stream; historical
`OPERATOR_EVENT` entries cannot reveal a newer diagnostic image's startup cause.
Confirm that the selected image publication includes the startup logging change.
