# Deploy to AWS

Everything is Terraform, driven by four GitHub Actions workflows. There are no
deployment scripts: workflows only build images, upload the UI and run
`terraform plan/apply`. Design decisions are in
[ADR-036](adr/ADR-036-terraform-only-minimal-aws.md).

## Layout

| Terraform root (`infrastructure/terraform/aws/`) | Owns | State key |
|---|---|---|
| `foundation/` | VPC, NAT instance, shared ALB + ACM + DNS zone, ECS cluster, Cloud Map, RDS PostgreSQL, security groups, KMS keys, SNS/SQS, S3 buckets, ECR repositories, generated credentials, alarms | `nigson/<env>/foundation.tfstate` |
| `services/identity/` | Keycloak service + database-setup init container + realm-setup sidecar | `nigson/<env>/identity.tfstate` |
| `services/commerce/` | Commerce/BFF service + owner migration init container | `nigson/<env>/commerce.tfstate` |
| `services/experience/` | Experience service + owner migration | `nigson/<env>/experience.tfstate` |
| `services/integration/` | Integration service (private, no ALB route) + owner migration | `nigson/<env>/integration.tfstate` |
| `services/frontend/` | CloudFront distribution and certificate for the static UI | `nigson/<env>/frontend.tfstate` |

The frontend workflow uploads each release to `releases/<sha>/`: content-hashed `*.js`/`*.css` with `Cache-Control: public, max-age=31536000, immutable`, page images under `assets/` (stable names referenced by CMS content) with `public, max-age=86400, stale-while-revalidate=604800`, everything else (`index.html`, `remoteEntry.json`, import maps, federation manifest) with `no-cache`, so browsers never pair a previous release's manifest with the new shell.

Service roots read the foundation through `terraform_remote_state`. Shared
building blocks are `modules/fargate-service` (task definition, IAM, ECS service,
ALB rules, Cloud Map, scaling) and `modules/owner-service` (Java owner defaults).
Per-environment inputs live in each root's `<env>.tfvars`.

## One-time GitHub setup

Environments `stage` and `prod` (Settings → Environments; restrict both to the default
branch, and give `prod` required reviewers so every prod run waits for approval).
Stage and prod share one AWS account and the same credentials: store the AWS values as
repository secrets (or copy them into each environment).
Prod runs in the same region as stage by default (the repository `AWS_REGION`). To run it
elsewhere, set `AWS_REGION` as a variable on the `prod` environment (it overrides the
repository value for prod jobs only) and see *Prod in its own region* below. Keep
`NIGSON_GOOGLE_MAPS_BROWSER_KEY` and `NIGSON_GTM_CONTAINER_ID` at repository level: the
frontend build job runs outside any environment and sees only repository variables.

| Kind | Name | Value |
|---|---|---|
| Secret | `AWS_ACCOUNT_ID` | twelve-digit account ID |
| Secret | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | provisioner credentials |
| Variable | `AWS_REGION` | stage region at repository level, e.g. `eu-west-1` (default); prod overrides it as a `prod` environment variable |
| Variable | `NIGSON_GOOGLE_MAPS_BROWSER_KEY` | optional public Maps JavaScript key for address autocomplete (see below) |
| Variable | `NIGSON_GTM_CONTAINER_ID` | optional Google Tag Manager web container, e.g. `GTM-XXXXXXX` (see below) |

**Address autocomplete.** In Google Cloud, create a separate API key with *Maps JavaScript API*
and *Places API (New)* enabled, restricted by HTTP referrer to `https://stage.nigson.com/*` and
`https://shop.nigson.com/*` (plus `https://nigson.com/*` if prod moves to the apex). It is public (it ships in the page),
so store it as a repository variable, not a secret, and re-run the Frontend workflow. Without it the
address form keeps typed addresses and server-side geocoding only. (The Maps JavaScript API
is needed only to load Google's Places search box; no map is shown.)

**Tag manager and consent.** With `NIGSON_GTM_CONTAINER_ID` set, the shell shows a cookie banner
(Accept all / Reject optional / Choose, reopened from *Cookie settings* in the footer), sets
Google Consent Mode v2 defaults to denied before loading GTM, and remembers the choice for 180 days
in `localStorage` (`nigson.consent`). Unset, nothing loads and no banner shows. Admin pages and the
sign-in callback are never tracked. The app pushes only these data-layer events, with product SKU,
name, category, brand, price in naira and quantity, and never names, emails, phones or addresses:
`page_view` (on every SPA navigation; `page_location` keeps only `utm_*`, `gclid`, `gbraid`,
`wbraid`, `fbclid`, `ttclid`, `ScCid`), `view_item_list`, `view_item`, `add_to_cart`,
`remove_from_cart`, `view_cart`, `begin_checkout`, `add_shipping_info`, `add_payment_info`,
`purchase` (once per order per browser, when paid or placed as cash on delivery; `transaction_id`
is the order number), `login`, `generate_lead` (`lead_type`: quote, contact, partner, newsletter)
and `nigson_consent_update`.

Configure the container in GTM (marketing owns it; one container serves stage and prod):
- GA4: a Google tag with the measurement ID chosen by a *Lookup Table* on `Page Hostname`
  (stage vs prod properties), `send_page_view` false, plus one GA4 Event tag on the custom events
  above using the data layer's `ecommerce` object. Fire `page_view` from the custom event, not
  *History Change* or *All Pages*, or views double count.
- Meta, TikTok and Snap: their Community Template Gallery tags, mapping `view_item`,
  `add_to_cart`, `begin_checkout`, `add_payment_info`, `purchase` and `generate_lead` to the
  platform events, with *Additional consent checks* requiring `ad_storage` and `ad_user_data`.
  GA4 tags rely on built-in consent (`analytics_storage`).
- Test in GTM Preview on stage before publishing. Server-side conversion APIs (Meta CAPI, TikTok
  Events API) are not wired; they would need a new ADR.

## Deploy order

1. **Infra — Foundation**, action `apply`. Creates the encrypted state bucket
   `nigson-<account>-<region>-terraform-state` on first run, then the foundation.
   The job summary lists the zone name servers and the NAT egress IP.
2. Delegate the zone once at the registrar: in Squarespace DNS add `NS` records
   named `stage` with the four name servers. Certificates validate after that;
   re-run step 1 if the first apply timed out waiting for validation.
3. **Infra — Deploy Services**, service `all`, action `apply`. Builds and pushes
   images tagged with the commit SHA (skipped when the tag exists), then applies
   identity first and the three owner services in parallel. Each apply waits for
   the ECS deployment to become steady; the ECS circuit breaker rolls back a
   failed rollout and the job fails.
4. **Frontend — Build and Deploy** (dispatch). Uploads the build to
   `s3://<bucket>/releases/<sha>/`, then points CloudFront at that prefix.

Order and shipping emails (ADR-038) need the foundation applied first: step 1 creates the SES
configuration set and step 3 grants Integration `ses:SendEmail` as `no-reply@nigson.com`. They reach
customers only after SES production access is granted (see `runbooks/notifications.md`).

Re-deploying any single service is step 3 with that service selected. Images are tagged
with a hash of their sources, so a service whose code is unchanged is a no-op. Rollback:
re-run the workflow from the earlier commit (images and UI prefixes are kept).
Use action `plan` to review changes first.

## Production (prod)

Prod uses the same four workflows with environment `prod`; each Terraform root reads
`prod.tfvars` and keeps its own state (`nigson/prod/<root>.tfstate`). Differences from
stage:

| | stage | prod |
|---|---|---|
| Domain | `stage.nigson.com` (delegated) | `shop.nigson.com` (delegated; `zone_subdomain = "shop"`). nigson.com DNS stays at Squarespace |
| Providers | Paystack TEST, PandaGo stage | Paystack LIVE, PandaGo LIVE (`environment = "prod"` selects LIVE) |
| Upload scanning | none (`stage-unscanned`) | ClamAV sidecar in Integration (`malware_scanner = "clamav"`) |
| Market enablement | `NIGSON_STAGE_MARKET_ENABLEMENT` | `market_enablement = true` → `NIGSON_PROD_MARKET_ENABLEMENT` (same checks) |
| Capacity | Fargate Spot | on-demand (`use_spot = false`); Integration 1 vCPU / 3 GB |
| Data | disposable | `protect_data = true`, `db.t4g.small`, 7-day backups, 30-day logs |
| Keycloak realm | `nigson-stage` | `nigson-prod` (sign-up and email verification in both) |

Internal service calls use HTTP on the private service ports inside the VPC in both
environments (security groups, workload tokens and signed actor assertions still apply).

### 1. SSM parameters

Create these before deploying the services (AWS console → Systems Manager → Parameter
Store, or `aws ssm put-parameter --type SecureString --name <name> --value <value>`).
Values are the LIVE equivalents of the stage ones; never reuse TEST keys.

`/nigson/prod/commerce/`

| Name | Value |
|---|---|
| `PAYSTACK_SECRET_KEY` | Paystack **live** secret key (`sk_live_…`) |
| `NIGSON_PAYSTACK_INTEGRATION_ID` | Paystack live integration ID (Settings → Preferences) |
| `NIGSON_ORDER_MERCHANT_ACCOUNT` | merchant account reference used on orders |
| `NIGSON_ORDER_STOCK_LOCATION_PRIORITY` | prod warehouse UUIDs, comma-separated (create the warehouses first, then redeploy Commerce) |
| `NIGSON_PRICING_PAYMENT_APPROVAL`, `NIGSON_PRICING_CARRIER_APPROVAL`, `NIGSON_FULFILLMENT_APPROVAL` | your approval references for live payments, carrier pricing and fulfillment |
| `NIGSON_PRICING_PROVIDER_APPROVAL_UNTIL`, `NIGSON_FULFILLMENT_APPROVAL_UNTIL` | approval expiry (ISO-8601 instant) |
| `NIGSON_CARRIER_ACCOUNT_FINGERPRINT` | SHA-256 of the live PandaGo identity, see below |

`/nigson/prod/integration/`

| Name | Value |
|---|---|
| `PANDAGO_PRIVATE_KEY` | live PKCS#8 PEM (upload with `--value file://key.pem`) |
| `PANDAGO_CLIENT_ID`, `PANDAGO_KEY_ID`, `PANDAGO_CLIENT_VENDOR_ID` | live PandaGo client values |
| `NIGSON_PANDAGO_APPROVAL`, `NIGSON_PANDAGO_APPROVAL_UNTIL`, `NIGSON_PANDAGO_SENDER_NOTES` | live approval reference, expiry, rider notes |
| `GOOGLE_GEOCODING_API_KEY` | Google Geocoding key (restrict it to the NAT egress IP) |

The carrier fingerprint uses mode `LIVE`:

```bash
printf '{"clientId":"%s","mode":"LIVE","provider":"PANDAGO","scope":"pandago.api.ng.*","vendorId":"%s"}' "$CLIENT_ID" "$VENDOR_ID" | sha256sum | cut -d' ' -f1
```

The foundation generates everything else (database, Keycloak clients, KMS keys, wrapped
keys). To launch without checkout first, set `checkout_enabled = false` and
`delivery_enabled = false` in the commerce/integration `prod.tfvars`; the parameters are
then not needed.

### 2. Delegate shop.nigson.com

nigson.com keeps its name servers and records at Squarespace (website, Google mail,
SendGrid, SES DKIM). Prod gets its own zone `shop.nigson.com`, delegated like stage:

1. **Infra — Foundation**, environment `prod`, `apply`. It creates the `shop.nigson.com`
   zone; the four name servers are in the job summary, or under Route 53 → Hosted zones →
   shop.nigson.com → NS while the apply waits for certificates.
2. At Squarespace, add four `NS` records named `shop` with those values. Change nothing
   else. The ACM certificates validate once they resolve; re-run step 1 if the first apply
   timed out waiting for validation.

To serve prod at the apex later, set `zone_subdomain = ""` with `delegated_subdomains =
["stage"]`, copy the Squarespace records into `dns_records`, set `www_redirect = true` in
`services/frontend/prod.tfvars`, and move the domain's name servers to Route53.

### 3. Deploy

1. **Infra — Deploy Services**, `prod`, service `all`, `apply` (also publishes the
   `clamav` sidecar image).
2. **Frontend — Build and Deploy**, `prod`.
3. Sign up at `https://shop.nigson.com`, then run **Ops — Grant First Admin** with `prod`
   and your Keycloak user ID (realm `nigson-prod`, console at
   `https://identity-admin.shop.nigson.com` from `identity_admin_cidrs`).
4. Admin → Market Settings: activate catalogue metadata, create products, link an
   active NGN retail book, enter the approved tax policy (with its approval reference),
   returns revision and NG delivery, and enable the market.
5. Paystack dashboard (**live** mode): webhook `https://api.shop.nigson.com/wh/paystack`,
   callback `https://shop.nigson.com/checkout/success`. Give PandaGo and Google the NAT
   egress IP from the foundation summary if they allowlist callers.

Prod roughly doubles stage's monthly cost (on-demand tasks, a larger database, 3 GB
for Integration and longer log retention).

## How the old scripted steps work now

| Previously (Python) | Now (Terraform) |
|---|---|
| Owner database roles/schemas, Keycloak database | `database-setup` init container in the identity task (idempotent; Keycloak starts only after it succeeds) |
| Realm and client provisioning | `realm-setup` sidecar beside Keycloak, through `identity-admin.<zone>` |
| One-shot owner migration tasks | `migration` init container in each owner task (the app starts only after it succeeds) |
| Secret seeding | Write-only SSM SecureStrings generated by Terraform (never in state) |
| Session wrapped key | KMS `GenerateDataKeyWithoutPlaintext` run once by the foundation |
| Release selection and rollback | Commit-SHA image tags, digest-pinned task definitions, ECS circuit breaker |

Set `provision_realm = false` in `services/identity/<env>.tfvars` once the realm
is provisioned and the Keycloak bootstrap admin has been retired.

## Configuration and secrets

- Feature/provider settings: `settings` in `services/<name>/<env>.tfvars` (plain
  values; names that look like secrets are rejected). Security, database identity
  and TLS are bound by Terraform and cannot be overridden.
- Provider secrets: create `SecureString` parameters, then list their names:

  ```bash
  aws ssm put-parameter --type SecureString --name /nigson/stage/commerce/PAYSTACK_SECRET_KEY --value '<value>'
  ```

  and set `secret_names = ["PAYSTACK_SECRET_KEY"]`. A missing parameter stops the
  task from starting (fail closed). Local, test and stage use Paystack TEST and
  PandaGo stage endpoints only.
- Give providers that allowlist IPs the NAT egress IP from the foundation summary.

## Email verification (Amazon SES)

Stage and prod realms set `verifyEmail`: new sign-ups, and existing accounts at their next
login, must click a link emailed from `no-reply@nigson.com` (foundation `email_from`).
Keycloak sends it through Amazon SES SMTP (`email-smtp.<region>.amazonaws.com:587`,
STARTTLS); the realm-setup sidecar writes the realm's SMTP server and refuses to require
verification without one.

- **SES identity:** the stage foundation (`manage_email_identity = true`) creates the
  account's `nigson.com` domain identity with Easy DKIM; prod looks it up. While nigson.com's DNS is at Squarespace, add
  the three CNAMEs listed in the stage foundation job summary (`email_dkim_records`) at
  the registrar; SES marks the domain verified once they resolve. Add a DMARC record too,
  e.g. `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<your address>` (prod: `dns_records`).
- **Credentials:** each foundation creates the IAM user `nigson-<env>-ses-smtp`, allowed
  only `ses:SendRawEmail` as `email_from`. The AWS CLI creates its key, derives the SMTP
  password and writes `/nigson/<env>/identity/smtp_username` and `smtp_password`
  (SecureString); they never enter Terraform state. To rotate, delete the
  `smtp_password` parameter, re-apply the foundation, then redeploy identity.
- **SES production access (required):** new SES accounts are in the sandbox and can only
  send to verified addresses. In the SES console request production access (transactional
  email, low volume) before enabling this for real users; until it is granted, verify the
  addresses you test with under SES → Identities. **Existing stage accounts, including
  administrators, cannot finish signing in until their verification email arrives.**
- **Same region (default):** stage owns the `nigson.com` SES identity
  (`manage_email_identity = true` in stage); prod keeps it `false` and looks it up; the DKIM CNAMEs stay at Squarespace (or the
  nigson.com zone, if prod serves the apex). Apply the stage foundation first. SES production
  access is per region, so one request covers both.
- **Prod in its own region:** SES identities, sandbox status and production access are per
  region. Prod sets `manage_email_identity = true`, creates its own `nigson.com` identity and
  publishes that identity's DKIM CNAMEs in its zone. Request SES production access in the prod
  region too. Before moving nigson.com to Route53, add stage's three DKIM CNAMEs (stage
  foundation output `email_dkim_records`) to prod's `dns_records`, or stage email stops verifying.
- Order: apply the foundation, then deploy identity (`provision_realm = true` applies
  the realm settings). Keycloak reaches SES on port 587 through the NAT.

## First administrator

Staff authority is Commerce data, not a Keycloak role. To make the first
administrator in an environment:

1. The person signs up and signs in once at `https://<zone>` (this creates their
   Commerce party).
2. Find their Keycloak user ID (a UUID): Keycloak admin console on
   `identity-admin.<zone>` → realm `nigson-<env>` → Users → the user → ID. The admin
   host only accepts the NAT IP and `identity_admin_cidrs` (foundation tfvars); sign
   in with `nigson-bootstrap` and SSM `/nigson/<env>/identity/bootstrap_password`.
3. Run **Ops — Grant First Admin** with that ID, a reason and the roles (default
   `ADMIN,FINANCE,CONTENT_PUBLISHER`). Terraform (`first-admin` root) defines a
   one-shot task with the Commerce runtime database role and runs it once.

In one transaction, serialized with the application's role-change lock, the task
checks that no ACTIVE party holds an unrevoked ADMIN assignment and that exactly
one ACTIVE party matches the issuer and user ID. It then inserts the role
assignments and one `STAFF_ROLE_GRANT` audit record per role (actor
`first-admin-provisioner`, typed reason `OPERATOR_REQUEST`), and increments the
party version. The reason text is not stored in the database (audit redaction
policy); it stays in the workflow run. Failures print only a code such as
`FIRST_ADMIN_ALREADY_EXISTS` or `FIRST_ADMIN_PARTY_NOT_FOUND`. The person signs out
and in again, then manages further staff under `/admin` → Users.

## Enabling the Nigeria market

`NIGSON_STAGE_MARKET_ENABLEMENT=true` (stage) and `NIGSON_PROD_MARKET_ENABLEMENT=true`
(prod, from `market_enablement = true`) are set by the commerce Terraform root; Commerce
refuses each flag in any other environment. With it, an ADMIN can enable the NG market
once all drafts are complete. Use **Admin → Commerce Settings → Market Settings**
(`/admin/markets`, ADMIN only; reads API-247):

0. **Catalogue setup (once):** click **Activate catalogue metadata**. Product creation
   returns `FEATURE_DISABLED` until `catalogue.metadata` (API-135) is active. This
   activates exactly what the product editor writes: unit `unit` (whole numbers) and
   division `ELECTRONICS` with its specification fields
   (`frontend/projects/shared-ui/src/lib/catalogue-metadata.ts`). A later click
   reports that it was already set up and changes nothing.
1. **Retail price book:** create, activate and link an NGN RETAIL book with at least
   one SKU price (listing products needs the Content Editor role), or link an
   existing active book.
2. **Tax, returns and delivery:** the approved tax mode, rate (decimal fraction,
   e.g. `0.075`) and approval reference; the returns policy revision; NG delivery
   with its address rules. Nothing is pre-filled as an approval.
3. Tick **Market enabled** and save. Commerce rejects the change with
   `MARKET_RULE_VIOLATION` until the tax policy, returns revision, currently
   effective active RETAIL book and delivery-enabled NG destination are all valid.
4. Mark products eligible for NG (Content Publisher) from the product editor.

Enabling makes the catalogue and prices available. Checkout additionally needs the
payment and carrier qualification settings (`NIGSON_PRICING_*`, Paystack TEST and
PandaGo stage) and stays unavailable until they are configured.

## Product images and files

Product image and brochure uploads (Commerce files) are enabled in every environment.
The foundation's `malware_scanner` chooses how uploads are scanned:
`guardduty` (default), `clamav` (prod, since GuardDuty is SCP-denied in this account)
or `none` (stage only).

1. The browser uploads with a presigned PUT straight to the **quarantine** bucket
   (SSE-KMS with the foundation files key; CORS allows only `https://<zone>`).
2. Commerce emits `file.scan.requested.v1`; Integration stores an `ASSET_SCAN` job and
   gets a verdict for the pinned version (checksum verified):
   - **guardduty:** GuardDuty Malware Protection for S3 tags each new version
     `GuardDutyMalwareScanStatus`; Integration reads the tag.
   - **clamav:** a `clamav` sidecar in the Integration task (image
     `infrastructure/docker/clamav`, ClamAV 1.4 with signatures downloaded by
     freshclam at start and refreshed 12 times a day) listens on `127.0.0.1:3310`.
     Integration streams the version to clamd, requires the streamed bytes to hash to
     the declared checksum, and writes the verdict to the version as the tag
     `NigsonClamavScanStatus` before reporting, so a retry re-reports the same result.
3. Integration reports to Commerce API-132: no threats → CLEAN; threats, unsupported
   or failed scans, a checksum mismatch or no verdict within 6 hours
   (`NIGSON_ASSET_SCAN_DEADLINE_HOURS`, e.g. clamd unavailable) → REJECTED. Pending
   uploads are polled every 30 seconds.
4. Commerce copies clean bytes to **public-media**, served by CloudFront at
   `https://<zone>/media/<key>` (`/assets/` stays with the site's own images) (origin access control; only Commerce and
   Experience public image/brochure keys are mapped), or to **private-assets**.

**CMS images.** Content editors (CONTENT_EDITOR or ADMIN) upload images from the page
and blog editors. The browser downsizes to 2000 px and re-encodes as WebP, then uses
Experience API-114/115 through the Commerce relay; the bytes go to quarantine and,
once clean, to **public-media** under `<env>/experience/image/…`. Experience returns
the permanent URL `NIGSON_PUBLIC_ASSET_BASE_URL + key` (set by its Terraform to
`https://<zone>/media/`, required in stage/prod) in the completion response and from
API-116, and the editor stores that URL in the page content. Keys are immutable, so a
replaced image gets a new URL and CDN caching needs no invalidation.

**Stage without a scanner:** this account's organization SCP denies
`guardduty:CreateMalwareProtectionPlan`, and stage skips the ClamAV sidecar to stay in
budget, so `foundation/stage.tfvars` sets `malware_scanner = "none"`. Stage then has
**no upload scanning**: Commerce and Experience (distributor proof, content files) run
`NIGSON_FILES_SCAN_MODE=none` and, as soon as an upload's size, type, checksum, owner
and encryption are verified, copy it to its final bucket themselves (recorded as
scanner `stage-unscanned`); Integration's scan jobs are off. Both refuse `none` outside stage, and the foundation refuses
`malware_scanner = "none"` outside stage. To scan in stage, set `clamav`, re-apply the
foundation, then deploy Integration (it publishes the `clamav` image), Commerce and Experience,
and give Integration at least 1 vCPU / 3 GB.

Costs: about $1/month for the KMS key, plus GuardDuty's per-GB scan charge or, for
ClamAV, the extra Integration memory (clamd holds the signatures in about 1.5 GB). A
job that Commerce refuses stops as FAILED for an operator (API-164); check the
`nigson.integration.jobs` metric and the Integration logs (`clamav/` streams for clamd).

## Checkout (Paystack TEST + PandaGo stage)

`checkout_enabled = true` (services/commerce/stage.tfvars) and `delivery_enabled = true`
(services/integration/stage.tfvars) switch on payments, order checkout, pricing and
PandaGo delivery quotes in TEST/SANDBOX mode (LIVE only in prod). Fixed values are in
each `main.tf`; everything account-specific is an SSM parameter listed in
`secret_names` and must exist before applying, or the task will not start:

- `/nigson/stage/commerce/`: `PAYSTACK_SECRET_KEY` (SecureString),
  `NIGSON_PAYSTACK_INTEGRATION_ID`, `NIGSON_ORDER_MERCHANT_ACCOUNT`,
  `NIGSON_ORDER_STOCK_LOCATION_PRIORITY` (warehouse UUIDs),
  `NIGSON_PRICING_PAYMENT_APPROVAL`, `NIGSON_PRICING_CARRIER_APPROVAL`,
  `NIGSON_PRICING_PROVIDER_APPROVAL_UNTIL`, `NIGSON_FULFILLMENT_APPROVAL`,
  `NIGSON_FULFILLMENT_APPROVAL_UNTIL`, `NIGSON_CARRIER_ACCOUNT_FINGERPRINT`
  (SHA-256 of the PandaGo identity, mode `TEST`).
- `/nigson/stage/integration/`: `PANDAGO_PRIVATE_KEY` (SecureString, PKCS#8 PEM),
  `PANDAGO_CLIENT_ID`, `PANDAGO_KEY_ID`, `PANDAGO_CLIENT_VENDOR_ID`,
  `NIGSON_PANDAGO_APPROVAL`, `NIGSON_PANDAGO_APPROVAL_UNTIL`,
  `NIGSON_PANDAGO_SENDER_NOTES`.

Provider TEST mode (official sandbox endpoints with test credentials) is used in every environment except `prod`, which alone requires LIVE; mocks stay test-only (`ProviderHttp`). Terraform selects LIVE only when `environment = "prod"`.
The foundation creates the payment-receipt KMS key and its wrapped data key. In the
Paystack dashboard (test mode) set the webhook URL to
`https://api.<zone>/wh/paystack` and the callback URL to
`https://<zone>/checkout/success`. Delivery addresses need coordinates (saved on the
address) unless a Google geocoding key is configured. Rider booking after payment
(`NIGSON_PANDAGO_BOOKING_ENABLED`) stays off.

## Product phase

`product_phase` in `foundation/<env>.tfvars` (stage: 3) selects the queue
subscriptions, realm scopes and the phase every service enforces. After changing
it, apply the foundation, then Deploy Services (all) so identity reapplies the
realm and every task picks up the new phase. Migrations are forward-only.

BP3 wiring is in Terraform (quote SKU eligibility, distributor entitlement and
review purchase proof through the `nigson-experience` client; database-backed lead
rate limiting with a generated HMAC key). Business decisions stay operator settings
and fail closed until set:

| Setting (service) | Effect while unset |
|---|---|
| `NIGSON_PRICING_DISTRIBUTOR_ENTITLEMENT` (commerce) | Distributor approval returns `FEATURE_DISABLED` |
| `NIGSON_RETURN_WINDOW_DAYS` (commerce; stage and prod: 7) | Return requests stay open after delivery (no window) |
| `NIGSON_DISTRIBUTOR_REQUIRED_DOCUMENT_TYPES`, `NIGSON_DISTRIBUTOR_RECIPIENT_GROUP`, `NIGSON_LEAD_RECIPIENT_GROUP` (experience) | No required documents; no staff routing. Without `NIGSON_LEAD_RECIPIENT_GROUP` (stage/prod: `sales-triage`), `POST /api/v1/quote-requests` returns `FEATURE_DISABLED`; staff links use `NIGSON_LEAD_ADMIN_BASE_URL`, set to the site origin by Terraform |

## Monthly cost (stage, eu-west-1, always on)

| Item | Approx. USD |
|---|---:|
| Application Load Balancer (hours + low LCU) | 19 |
| ALB public IPv4 addresses (2) | 7 |
| RDS PostgreSQL db.t4g.micro, 20 GB gp3, single-AZ | 16 |
| Fargate Spot: 1.5 vCPU / 4 GB across 4 services | 18 |
| NAT instance t4g.nano + Elastic IP + 8 GB disk | 8 |
| KMS keys (2), RDS-managed secret | 2.5 |
| Route 53 zones (2), CloudWatch logs (7 days) and 6 alarms, ECR | 4 |
| S3, CloudFront, SNS, SQS, ACM at low traffic | ~1 |
| **Total** | **~75** |

With `nightly_shutdown = true` (RDS stops and services scale to zero 21:00–06:00 UTC)
it is roughly **$55–60**. Spot prices vary; on-demand Fargate would add about $40.
The ALB and its IPs are about a third of the bill; going below $40 needs a
pay-per-request ingress instead, which requires an ADR (see ADR-036).

## Tear down

Destroy services first (**Infra — Deploy Services**, `all`, `destroy`), then the
frontend root and **Infra — Foundation** with `destroy` and the environment name
typed in `confirm`. Stage data is deleted (`protect_data = false`). Set
`protect_data = true` for any environment whose data must survive.

## Offline checks

```bash
make infra-check
```

Runs `fmt`, `validate` and mocked-provider plan tests for every root; no AWS
credentials are used. Real AWS behaviour (DNS delegation, certificate validation,
ECS rollout, Keycloak realm provisioning) is verified only by an actual apply.

## Troubleshooting

- **Certificate validation times out**: the registrar delegation is missing or not
  propagated; check `dig NS stage.nigson.com`, then re-run the foundation apply.
- **Service apply fails waiting for steady state**: open the service's log group
  `/nigson/<env>/<service>`; stream prefixes are the container names
  (`migration`, `database-setup`, `realm-setup`, the service name). A failed init
  container prevents the app from starting, and ECS rolls back.
- **Task fails with `ResourceInitializationError` for a secret**: a parameter
  listed in `secret_names` does not exist in SSM.
- **Realm sidecar exits with `realm_login`**: Keycloak did not become reachable
  through `identity-admin.<zone>` within 15 minutes, or the bootstrap admin was
  retired while `provision_realm` is still true.
- **Credential rotation**: generated credentials are written once. Rotating a
  database password is an operator procedure (update the role and the SSM value
  together); changing it in SSM alone makes the database setup fail closed.
