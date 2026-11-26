# CUSTOMER-REVIEWS-UI-001 implementation report

Status: IMPLEMENTED AND OFFLINE-VERIFIED; runtime browser acceptance pending

## Objective

Connect the existing verified-purchase review backend to the customer order experience. A customer may submit one review for an eligible delivered order line. The review remains `PENDING` until existing Content Publisher moderation publishes it, after which the existing product review section displays it.

## Scope

- Add the owning product identifier to customer order-line reads.
- Require delivery before Commerce confirms review purchase eligibility.
- Add an owner-scoped current-customer review-status read through Commerce and Experience.
- Add a review action and durable submitted-state badges to delivered order items.
- Reuse the existing moderation and public product-review reads.
- Remove the misleading reviewer-name input; public reviewer identity remains anonymized.

## Explicit exclusions

- No automatic publication or rating incentives.
- No guest reviews or reviews for undelivered/refunded quantities.
- No staff impersonation, reviewer identity exposure, or changes to moderation roles.

## Verification

- PASS: Dockerized Oracle JDK 25 full reactor `mvn install -DskipTests`; production and test sources compiled for all eight modules.
- PASS: 6 focused review/order/authorization contract tests, including API-246 owner scope and additive `productId` order-line contract.
- PASS: Angular template/compiler checks for Account and Shop plus TypeScript library compilation for Shared UI.
- PASS: backend and frontend `git diff --check`.
- EXPECTED LIMITATION: the PostgreSQL-backed engagement/order acceptance tests were compiled but not executed in this increment because the isolated acceptance database harness was not started.
- PRE-EXISTING FAILURE: the broader observability contract test reports the already documented route-catalog drift (14 existing routes); this change did not alter that assertion or those routes.

## Runtime acceptance

After rebuilding/restarting Commerce, Experience and the frontend, verify a delivered order shows `Write a review`; submission shows `Review awaiting moderation`; Content Publisher publication changes the badge to `Review published`; and the published review appears on that product detail page. Undelivered orders must not show the action and direct submissions must fail purchase proof.

## Runtime authorization correction

The first browser run consistently returned `403 ACCESS_DENIED` for API-246 even after a fresh login and restart. Correlated Commerce and Experience logs proved the signed request reached Experience. The route was present in the workload registry but missing from Experience's authenticated HTTP matcher, so Spring Security fell through to `denyAll()`. Added `/api/v1/me/reviews` to the authenticated matcher and a source-level boundary regression.
