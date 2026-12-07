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
