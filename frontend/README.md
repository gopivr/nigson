# Nigson UI

Angular Native Federation shell and seven remotes, in the Nigson monorepo.

From the repository root, use `make ui-install`, `make ui-dev` and `make ui-test`.
Use Node 24.15.0. The dev server opens at http://localhost:4200 and proxies API
requests to the Java services.

- [Local setup](../docs/LOCAL_APPLICATION_GUIDE.md)
- [AWS deployment](../docs/DEPLOYMENT.md)
- [Frontend packaging](deployment/README.md)

`npm run build:release -- --output /absolute/path/to/new-release` builds all apps
with same-origin federation URLs; the output directory must not exist.
The frontend never receives AWS keys or payment secrets.

Load performance:
- The shell registers only `marketing` and `shop` at start-up (`projects/shell/src/app/remotes.ts`);
  `auth`, `account` and the admin remotes are registered on first use. Route loaders call
  `loadRemote(name, exposed)`, not `loadRemoteModule` directly.
- The app initializer waits only for `/bff/session`; market, cart and profile load in the background.
- `@lucide/angular` is not shared through federation, so each app bundles only the icons it uses.
- Every PNG/JPEG in `projects/shell/public/assets` needs a `.webp` sibling
  (`python3 scripts/assets/webp.py`, Pillow required); `build:release` fails otherwise. CloudFront
  serves the WebP under the original URL to browsers that accept it, so CMS content keeps `.png`/`.jpg`
  paths. Page images cache for a day, so give a replaced image a new file name.

Shopper pages:
- Guest checkout (ADR-037): Add to Cart starts a guest session through `SessionService.ensureShopper()`
  (`POST /bff/guest`) instead of redirecting to sign-in. `canShop()` is true for signed-in or guest
  sessions; `authenticated()` stays account-only. Checkout saves the guest's name and email with
  `PUT /api/v1/me/guest-contact`; a guest who signs in keeps their cart lines for the tab.
- The shell sets the document title and meta description on every navigation
  (`shared-ui` `pageMeta`); product pages refine them with the product name. Unknown URLs
  render the shell's not-found page with `robots: noindex` (CloudFront still answers 200).
- Failed API calls on shopper pages show plain wording from `shopperFailure` without paths,
  codes or references (those go to the console and to staff pages). Failed GET 400/404 reads
  are left to the page, e.g. "We couldn't find that product".
- `build:release` sets the inline `ngDevMode` global to `false`; release bundles are optimised.
