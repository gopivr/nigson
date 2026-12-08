# ADR-037: Guest checkout

Status: User-authorized implementation, 8 December 2026 (UX audit issue 1). Supersedes
ASSUMPTION-001 (account-only checkout).

## Decision

Shoppers can add to cart and check out without an account. A guest is an ordinary Commerce
party with the reserved identity issuer `urn:nigson:guest` and subject equal to its party id,
bound to one tokenless server-side BFF session. Keycloak still supplies every account
identity; a guest has no Keycloak identity and can never become one by email.

- **API-250 `POST /bff/guest`** (exact `{}`, same-origin `Origin`): returns the current
  account or guest session unchanged (200); otherwise provisions the guest party, an empty
  customer profile and a PostgreSQL Spring Session record (`SessionRecord` with the guest
  issuer, no provider tokens, 30-minute idle and 12-hour absolute expiry) and sets the cookie
  (201). Admission is limited to 20 per keyed socket-IP fingerprint and 20000 globally per
  rolling hour in the owner-local `commerce.guest_admission` table (Commerce066), pruned on
  every admission.
- **API-251 `PUT /api/v1/me/guest-contact`**: guest only (accounts get 403); CSRF and
  durable idempotency; sets the receipt name and email (unverified). Checkout attempts by a
  guest without them fail `PARTY_RULE_VIOLATION`, so Paystack and order emails always have
  an address. Phone and delivery address use the existing address API.
- `SessionDTO` gains `guest`. A guest session returns `authenticated=false`, its CSRF token,
  expiry and receipt name; no party id or roles.
- **Deny by default.** The BFF trust filter lets a guest session reach only: cart
  (API-032–035), cart delivery quotes, personalized SKU price, own addresses and coverage,
  guest contact, checkout quote and attempt, own order, payment, tracking and cancellation,
  and logout. Profile, order history, returns, wishlist, reviews, organizations, partner,
  quote and staff routes return 401. Domain services still see a CUSTOMER actor, so
  ownership, pricing, stock, carrier and Paystack rules are unchanged.
- Commerce signs delegated actor assertions for guests as for accounts. Integration
  additionally accepts the guest issuer for the PandaGo quote and coverage calls Commerce
  makes on a guest's behalf; it still verifies the Commerce-signed assertion.
- Wholesale, distributor and affiliate buying keep requiring sign-in: organization context
  needs a membership a guest cannot have.

## Consequences

- A guest sees its order on the confirmation page while the guest session lives (30-minute
  idle, 12-hour absolute). There is no order lookup by email or number, and no order or
  shipment email exists yet for any customer: Commerce exposes order email context (API-122)
  only for verified emails, and Integration has no order-notification sender. Guest emails
  are unverified, so guests stay excluded even once one is built.
- Signing in starts a new account session; the guest session ends. The storefront keeps the
  guest's cart lines for the tab and adds missing lines to the account cart. Earlier guest
  orders are not merged into the new account (no party merge by email).
- The confirmation page offers an optional account; it does not move the guest order.
- Guest parties stay with their orders for the same retention as account orders. Abandoned
  guest parties without orders have no automated cleanup yet; any purge needs an approved
  retention rule.
- Owner boundaries are unchanged: Commerce owns the guest party, session and admission
  table; no cross-owner SQL or foreign key. Rollback of Commerce066 drops only the
  admission budget table.
