# Commerce notification operations

API-122 supplies minimal current order/email context to exact integration notification.read workload JWTs. An inactive or blank recipient, or an account whose email Keycloak has not verified, fails closed; an ADR-038 guest receipt address qualifies for that order's transactional emails. Integration validates the allowed job/type/order; this endpoint grants no consent and sends no message. Integration must call experience API-127 immediately before sending; unavailable eligibility suppresses/fails dispatch rather than allowing it. The residual withdrawal race after provider acceptance is recorded by the sender. No cross-owner SQL.

API-133 accepts exact notification.write workload JWTs and immutable SENT/FAILED/SUPPRESSED/UNKNOWN outcomes. Browser idempotency and durable job/state keys both deduplicate. Job UUID cannot be rebound to another order. Same-state contradictory reference409; late states are retained as history. SENT indicates provider acceptance, never order delivery. Owned audit and acknowledgement commit atomically. Failed work remains visible to OPERATIONS through API-163's integration-owned job view. Existing receipt ledgers retain minimal state/key/resource/hash; raw provider references and messages are not copied into audit. No purge job or retention approval is introduced; preserve business dedup when retention is eventually approved.

API-165 requires current ADMIN, no organization context, session CSRF and recent MFA15m. NIGSON_NOTIFICATION_TEMPLATES_ENABLED defaults false and fails before creating intent. Enable only with explicit NIGSON_INTEGRATION_BASE_URL under the same private target policy as job operations. Production has no mock fallback. Template syntax is literal text and exact double-braced flat allowlisted variables; nested expressions, helpers, triple braces and arbitrary schemas are rejected. EMAIL rendering escapes literal and variable HTML. BCP47/channel/classification and phase guards are enforced. A WhatsApp provider template identifier is metadata, not evidence of approval.

Template creation has no required If-Match in the master request and no read/version field. Forward any supplied quoted version exactly; the worker enforces stale versions and immutable activated revisions. New creates never synthesize version0. Actual worker ETag is forwarded when present; if a supplied version is used, a missing ETag is uncertain. Existing-version discovery needs an approved worker contract before an editing UI can infer versions.

Commerce stores API-165-PRIVATE-ACK command UUID/hash and CALLING30s lease before unlocked token/KMS/HTTP. UNKNOWN keeps that UUID; repeat the identical browser key/body/version to reconcile the worker's command acknowledgement. Never choose a new key to recover uncertainty. Concurrent active lease returns409. A failed final audit leaves CALLING recoverable after lease expiry. Current ADMIN/MFA are checked on all cached replies. Fixed API-142 accepts the signed ADMIN assertion bound to exact method/path/body/correlation. HTTP has no redirects or application retries, bounded64KiB response and6s overall deadline.

Metrics: nigson.notification.outcomes tagged state increments only after a new outcome commits; nigson.notification.templates tagged outcome records ACKNOWLEDGED/UNKNOWN. Audit carries resource/revision/state only. Do not log template text, recipient email, JWTs, signed actors, credentials or provider payloads.

Verification: `make notification-check` runs isolated PostgreSQL migrations, current auth/MFA/CSRF, signed local worker HTTP, audit rollback, concurrent dedup and timeout-after-acceptance checks. Synthetic zero-charge order and dummy identity fixtures do not approve commercial rates or live delivery. Real email/Twilio sender/template credentials, integration sender consent qualification and live provider checks remain NOT_RUN until their respective roadmap increments and activation inputs are complete.

Phone destinations (MSG-001 / ADR-017, engineering IN_PROGRESS): public183–186 use current BFF CUSTOMER/session/CSRF and fixed private201–204. Experience alone stores phone/code ciphertext and keyed hashes. Pending proof expires at10min, five incorrect attempts commit even when the public operation returns a safe422; matching failed-command replay consumes no additional attempt. Three proof requests/hour/party+destination; replay uses the same original pending proof/job. Only explicit requested channel/purposes are granted after proof; no cross-channel fallback. Arbitrary/unapproved policy versions deny. One active phone/party/channel; withdraw old before activating another. Withdrawal or trusted API175 suppression wins before async cleanup and cannot be undone by cached confirmations. A new opt-in/key-identity migration policy must be explicitly reviewed; no automatic unsuppression.

API187 permits only the original deterministic job UUID (`UUID.nameUUIDFromBytes(ASCII contact-verification:<verification UUID>)`), exact integration notification.read and unexpired pending proof. It never reissues a code. Private API127 phone eligibility uses consent.read, no user actor, current explicit purpose and global suppression, with plaintext phone released only when eligible. Missing/mismatched destinations deny; API175 consent.write stores immutable suppression commands/audit before acknowledgement. Phone features do not implement EMAIL/newsletter eligibility.

`NIGSON_TEST_PHONE=true ENV=test python3 scripts/messaging/verify.py` runs native owned PostgreSQL, actual BFF/private HTTP/JWT/KMS, consent/attempt/race/audit checks. `make messaging-check` includes generated contract checks. This scope does not imply an implemented Twilio sender/status/inbound workflow or live delivery qualification. Remaining MSG-001 execution/callback work must continue before launch. Existing report preserves failed fixture-token/JWKS and protocol-parity checks.

Durable verification intake (ADR-018): integration's `NIGSON_MESSAGING_VERIFICATION_INTAKE_ENABLED` defaults false and requires private security. Explicit configuration supplies `APP_ENV`, uppercase `TWILIO_MODE` (`MOCK`, `TEST`, `LIVE`), `TWILIO_ACCOUNT_SID`, `TWILIO_MESSAGING_SERVICE_SID`, `NIGSON_MESSAGING_CREATION_GENERATION` (UUID), canonical `NIGSON_MESSAGING_LOCALE` and positive `NIGSON_MESSAGING_VERIFICATION_SMS_REVISION` / `NIGSON_MESSAGING_VERIFICATION_WHATSAPP_REVISION`. Synthetic templates/accounts belong only to local tests. Production requires LIVE and cannot fall back to a mock. These settings enable durable intake only; they do not enable provider dispatch.

EVT028 and its owner inbox, stable notification job, paired notification_dispatch and audit commit atomically. Exact active TRANSACTIONAL CONTACT_VERIFICATION templates are selected per channel/revision/locale; WhatsApp requires an explicit content SID. The frozen snapshot contains static template metadata and placeholders, never rendered proof/phone. Duplicate event IDs and semantic replays preserve original account, actual transport mode, template, generation and state. Audit failure rolls everything back so SNS/SQS can redeliver. An original job missing its paired intent is an integrity/UNKNOWN condition; stop dependent execution and investigate restoration consistency, never manufacture a replacement intent or resend. Changing configuration does not rewrite queued intent.

`NIGSON_TEST_PHONE=true ENV=test python3 scripts/messaging/intake_verify.py` qualifies paired intake, actual SNS/SQS redelivery, application flag wiring and phone/BFF regressions. `python3 scripts/messaging/schema_upgrade.py` qualifies old BP1 checksums/legacy UNKNOWN retention, repeat migration, empty rollback/reapply and populated rollback refusal. `ENV=test python3 scripts/messaging/callback_verify.py` runs signed API-188 ingress and API-189 owner persistence tests, plus sender/intake/phone regression against native PostgreSQL and local HTTP mocks. These commands require the documented Java/Docker environment. Inbound commands remain pending; PENDING intake is not provider acceptance.


Fenced verification sender (still engineering IN_PROGRESS): `NIGSON_MESSAGING_VERIFICATION_WORKER_ENABLED=false` defaults off and requires security plus enabled durable intake. It requires the same current Twilio account/service/mode, `TWILIO_BASE_URL`, `TWILIO_AUTH_TOKEN`, explicit `NIGSON_MESSAGING_CREATION_GENERATION` and `NIGSON_MESSAGING_CREATION_NOT_BEFORE` cutoff. Provide a nonsecret `NIGSON_MESSAGING_APPROVAL` reference and bounded `NIGSON_MESSAGING_APPROVAL_UNTIL`; worker polling delay is1000–300000ms. `NIGSON_TWILIO_STATUS_PUBLIC_URL` must be the configured fixed API-188 URL; `NIGSON_MESSAGING_WHATSAPP_BINDINGS` is a closed JSON map from explicitly approved HX content SIDs to numeric variable names mapped only to `code`/`expiresAt`.

Signed status receipts (engineering IN_PROGRESS): `NIGSON_MESSAGING_STATUS_ENABLED=false` defaults off in Commerce and Integration and requires private security. Configure `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, the exact externally registered `NIGSON_TWILIO_STATUS_PUBLIC_URL`, and fixed private `NIGSON_INTEGRATION_BASE_URL`. API-188 verifies the signature against that URL plus canonical `jobId` and the complete bounded form; it does not trust Host or forwarded headers. API-189 receives a workload-authenticated minimized receipt, binds the SID to an already checkpointed job/account, deduplicates by provider/SID/event hash and commits the monotonic delivery update with its audit. The public callback acknowledges only after that Integration transaction commits. Keep this feature disabled until the real endpoint/account/token configuration is qualified; offline tests do not qualify live provider delivery.

The dedicated request HMAC key uses `NIGSON_MESSAGING_REQUEST_KEY_REVISION` and KMS key ARN/wrapped-key configuration with purpose `nigson-integration-notification`, kind `request-hmac`, and that revision as context. Local/test may explicitly configure a distinct32-byte `NIGSON_MESSAGING_LOCAL_REQUEST_KEY`, never alongside wrapped/KMS settings. Production has no local key fallback. The HMAC covers the ephemeral destination and fully rendered request; only the keyed digest is persisted. Do not reuse phone consent HMAC/cipher keys.

The worker claims paired owner rows briefly, reads API-187 outside the transaction, then commits SUBMITTING and the keyed digest before the single unlocked Twilio POST. Uncertain acceptance remains UNKNOWN. Only an already saved SID permits GET reconciliation; a missing SID never grants a fresh send. Expired source context, source denial, stale generation, post-cutoff source events, account/mode/template drift, or missing paired intent fail closed. Each transition has an audit record; safe metrics omit recipient and rendered content. API-190 inbound WhatsApp remains pending.

Signed inbound WhatsApp and private staff reply (MSG-001 APIs 190 and 192–194, offline implementation; live activation NOT_RUN): inbound is disabled by default with `NIGSON_MESSAGING_INBOUND_ENABLED=false`; API-192/193 are disabled by default with `NIGSON_MESSAGING_STAFF_REPLY_ENABLED=false`, and the separate worker also requires `NIGSON_MESSAGING_STAFF_REPLY_WORKER_ENABLED=true`. Both paths require `NIGSON_SECURITY_ENABLED=true`, explicit Twilio account/token and messaging-service credentials, a registered `NIGSON_TWILIO_WHATSAPP_FROM`, and a configured status callback URL. Production callbacks use exact HTTPS URLs. Inbound additionally requires `NIGSON_TWILIO_WHATSAPP_PUBLIC_URL` and explicit `NIGSON_INBOUND_RETENTION_DAYS` (1–3650), the shared Experience phone HMAC key/version, and a distinct inbound AES key. Local/test may use `NIGSON_INBOUND_LOCAL_CIPHER_KEY`; other environments require KMS-wrapped material with purpose `nigson-experience-inbound`, kind `cipher`, and explicit revision. Staff reply requires a nonempty closed `NIGSON_MESSAGING_STAFF_REPLY_TEMPLATES` allowlist (currently only `STAFF_LEAD_REPLY`), the explicitly approved revision in `NIGSON_MESSAGING_STAFF_REPLY_TEMPLATE_REVISION`, the exact approved Twilio Content SID in `NIGSON_MESSAGING_STAFF_REPLY_PROVIDER_TEMPLATE_ID`, a revisioned 32-byte context cipher key (`NIGSON_MESSAGING_STAFF_REPLY_LOCAL_CIPHER_KEY` in local/test or KMS-wrapped material with purpose `nigson-integration-notification`, kind `staff-reply-cipher` elsewhere), and the independently revisioned request-HMAC key. The reply worker also requires `NIGSON_MESSAGING_STAFF_REPLY_APPROVAL`, an explicit operator/configuration gate, and a bounded `NIGSON_MESSAGING_STAFF_REPLY_WORKER_DELAY_MS`; configure the same creation-generation/locale, Integration workload identity, Experience private URL, and public status callback URL used by the notification worker. Production fails closed and must use real Twilio credentials, approved sender/template/account metadata, and KMS; never forward dummy credentials to Twilio. The inbound callback verifies all form fields against the configured URL before a single Experience transaction; STOP/UNSUBSCRIBE suppress the phone/channel and HELP returns fixed static TwiML. API-194 releases a verified inbound/consented phone only to Integration for a freshly signed SALES actor; Commerce API-192 validates its server-side session and CSRF then signs separate API-194 and API-193 actor assertions, while Integration API-193 persists an idempotent encrypted dispatch intent. The unlocked worker rechecks API-205 immediately before the one provider create and preserves UNKNOWN after uncertain acceptance. A scheduled bounded erasure clears inbound sender/body ciphertext at `retention_until`, retaining only keyed sender hash, provider SID and disposition for deduplication. Live activation and genuine provider qualification remain NOT_RUN until sender/account/template/key/retention inputs and provider credentials are supplied.

## Order and shipping emails (ADR-038)

Integration sends three transactional emails from `no-reply@nigson.com` through the Amazon SES API.
It uses its task role; no SMTP password is involved.

- **Order received.** Cash-on-delivery orders only, triggered by `order.pending.v1`.
- **Payment received.** Online payments only, triggered by `order.paid.v1`.
- **On its way.** Triggered by `shipment.changed.v1` with status `SHIPPED`. Includes the PandaGo
  tracking link. The worker waits up to 30 minutes for the link, then sends without it.

Configuration (Terraform sets all of it when `order_email_enabled = true`):

| Setting | Value |
|---|---|
| `NIGSON_ORDER_EMAIL_ENABLED` | `true` to start intake and the worker (default `false`) |
| `NIGSON_ORDER_EMAIL_FROM` | sender; must equal the foundation `email_from` and the IAM `ses:FromAddress` condition |
| `NIGSON_ORDER_EMAIL_FROM_NAME` | display name, `Nigson` |
| `NIGSON_SES_CONFIGURATION_SET` | `<prefix>-transactional` (TLS required, bounce/complaint suppression) |
| `NIGSON_PUBLIC_SITE_URL` | storefront origin for the My orders and contact links |
| `NIGSON_ORDER_EMAIL_WORKER_DELAY_MS` | poll delay, 1000 to 300000 (default 15000) |

The service also needs `NIGSON_SECURITY_ENABLED`, `NIGSON_EVENTS_ENABLED`, `AWS_REGION`,
`NIGSON_COMMERCE_BASE_URL` and the Integration workload client secret. Enabling the feature
anywhere else fails at startup; there is no local or mock transport.

Before customers receive mail:

1. The `nigson.com` SES identity must be verified (DKIM CNAMEs from the foundation output).
2. The SES account must have production access: SES console → Account dashboard →
   Request production access, transactional use case. While in the sandbox, SES refuses
   unverified recipients and those emails end FAILED (`EMAIL_REJECTED`).

Operations:

- State is in `integration.order_email`: one row per business key
  `order-email:<KIND>:<order or shipment id>`.
- `stage` values: PENDING → SUBMITTING → SENT, or SUPPRESSED / FAILED / UNKNOWN. `error_code`
  says why: `NOT_APPLICABLE`, `RECIPIENT_INELIGIBLE`, `ORDER_CANCELLED`, `TRACKING_PENDING`,
  `CONTEXT_UNAVAILABLE`, `EMAIL_THROTTLED`, `EMAIL_REJECTED`, `PROVIDER_OUTCOME_UNKNOWN`.
- UNKNOWN means SES may have accepted the message. It is never resent automatically. Check the
  SES sending statistics and the customer before any manual follow-up.
- Integration logs `ORDER_EMAIL_SENT`, `ORDER_EMAIL_SUPPRESSED`, `ORDER_EMAIL_FAILED` and
  `ORDER_EMAIL_UNKNOWN` with the kind, row id and code (never the address). Search the Integration
  CloudWatch log group for `ORDER_EMAIL_` to see why an email did not go out.
- `CONTEXT_INVALID` means the Commerce API-122 response failed validation, so nothing was sent.
  Migration 029 re-queued rows that failed this way before Commerce order numbers (`NIG_<hex>`)
  were accepted.
- Outcomes are recorded with Commerce through API-133. The metric is `nigson.order.emails`,
  tagged by `stage`. Logs and audit never contain the recipient, name or body.
- Changing the wording means a code change to `OrderEmailTemplates` and a new
  `TEMPLATE_REVISION`. The revision is stored on each submitted row.
- Live SES sending has not been run from this repository (NOT_RUN). Unit tests cover the
  wording and the state machine against a stateful SES simulator. The database tests need
  `NIGSON_TEST_JDBC_URL`.
