# ADR-038: Transactional order and shipping email through Amazon SES

Status: Accepted (2026-12-08). Offline implementation; live SES sending NOT_RUN.

## Context

Customers, including ADR-037 guests, received no email after ordering, so a guest had no way to
follow a delivery once the browser session ended. Commerce already exposed minimal order email
context (API-122) but only for verified emails, and Integration had no order email sender.
The owner chose the sender (`no-reply@nigson.com`, the Keycloak verification sender), approved
writing the wording, and authorized Amazon SES for transactional email.

## Decision

- Integration owns sending. Three emails, one per stable business key in the owned
  `integration.order_email` table (migration 028):
  - `ORDER_RECEIVED:<order>` from EVT-001 `order.pending.v1`. Sent only for cash on delivery.
  - `ORDER_PAID:<order>` from EVT-002 `order.paid.v1`. Sent only for online payment.
  - `ORDER_SHIPPED:<shipment>` from EVT-009 `shipment.changed.v1` with status `SHIPPED`. Carries the
    carrier (PandaGo) tracking link of that shipment. The worker waits up to 30 minutes for the
    link after dispatch, then sends without it.
- Intake runs in the event inbox transaction and stores no recipient, name or body. Several owned
  handlers may consume one event type; they share that transaction and its `processed_event` row.
- Each attempt reads current Commerce API-122 context outside SQL. API-122 now returns order id,
  status, payment method/status, totals, delivery area (city, region), line names/quantities/totals
  and per-shipment tracking. It still returns no address line, phone or profile.
- Recipient eligibility: an account party needs a Keycloak-verified email. A guest party's receipt
  address (API-251) qualifies without verification because the customer typed it for this order and
  it is used only for that order's service messages. Blank or inactive recipients get NOT_FOUND, and
  the email is SUPPRESSED.
- These are service messages about a purchase, not marketing, so they do not need Experience
  API-127 marketing or `ORDER_UPDATES` consent. They carry no promotional content. Deliverability
  protection comes from the SES configuration set `<prefix>-transactional`: TLS required, and
  addresses that hard-bounce or complain are suppressed by SES.
- Transport is the SES v2 `SendEmail` API with the Integration task role. The role may call
  `ses:SendEmail` only on the sender domain identity and that configuration set, and only when
  `ses:FromAddress` is the configured sender. No SMTP password and no SDK retries.
- Delivery semantics (AGENTS):
  1. Lease a PENDING row.
  2. Read context.
  3. Commit SUBMITTING.
  4. Make one unlocked SES call.
  5. Commit SENT with the SES message id.
  - A definite SES refusal returns the row to PENDING with backoff when retryable (throttling,
    paused sending, access denied), or FAILED otherwise.
  - Any uncertain result, or an expired SUBMITTING lease, is UNKNOWN and is never resent.
  - Context unavailability retries with bounded backoff (12 attempts), then FAILED.
  - Terminal outcomes are recorded with Commerce through API-133. The job is the row id, and the
    key is `oe-<id>-<state>`.
- Wording is static literal text in `OrderEmailTemplates` (revision `2026-12-08`). Every value is
  HTML-escaped, and there are no tracking pixels. Guests get no account link.
- `NIGSON_ORDER_EMAIL_ENABLED` defaults false. Enabling it requires security, events, AWS region,
  sender, site URL and Commerce workload configuration. There is no local, LocalStack or Mailpit
  transport: SES is reachable only in dev/stage/prod with real AWS credentials.

## Consequences

- Guests can follow a delivery from the shipping email after their session ends.
- If the SES account is still in the sandbox, SES refuses mail to unverified recipients. Those
  emails are FAILED (`EMAIL_REJECTED`) and are not retried. Request SES production access before
  relying on these emails.
- SES suppression is per address and applies to every SES email sent through this configuration
  set. Keycloak SMTP mail does not use the set.
- UNKNOWN rows need operator judgement. SES offers no idempotent lookup, so they are not
  reconciled automatically.
- Not covered: delivered, cancelled or refund emails, SMS/WhatsApp order messages, SES
  bounce/complaint event ingestion beyond SES suppression, and retention/purge of `order_email`
  rows. Retention needs an approved policy.
