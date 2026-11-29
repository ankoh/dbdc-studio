# Deploying dbdc.studio with Cloudflare Pages

The web app is built by Bazel in GitHub Actions and deployed to Cloudflare Pages as a prebuilt artifact, the same way
DashQL deploys dashql.app. Cloudflare does not clone or build the repository.

| Site | Follows | Pages project | GitHub environment | Job of `publish.yml` |
|---|---|---|---|---|
| `dbdc.studio` | `main` | `dbdc-studio` | `cloudflare-pages` | `pages_deploy` |
| `stable.dbdc.studio` | tags `vX.Y.Z` | `dbdc-studio-stable` | `cloudflare-pages-stable` | `stable_pages_deploy` |
| `dev.dbdc.studio` | the pointer `dev` | `dbdc-studio-dev` | `cloudflare-pages-dev` | `dev_pages_deploy` |
| `coverage.dbdc.studio` | `main` (coverage report) | `dbdc-studio-coverage` | `cloudflare-pages-coverage` | `coverage_pages_deploy` |

All four deploy the `dbdc_studio_app_pages` artifact (`bazel-bin/packages/dbdc-studio-app/pages_deploy/`), except
coverage, which deploys `coverage_site` from `coverage.yml`.

## One-time setup

1. The zone `dbdc.studio` must be active in the Cloudflare account.
2. Create four Cloudflare Pages **Direct Upload** projects, `dbdc-studio`, `dbdc-studio-stable`, `dbdc-studio-dev` and
   `dbdc-studio-coverage`, each with production branch `main`. Do not connect the GitHub repository through
   Cloudflare's Git integration. `wrangler pages deploy` fails if the project does not exist.
3. Create a Cloudflare API token with `Account > Cloudflare Pages > Edit`, scoped to the account.
4. Add the GitHub Actions secrets, to the repository or to all four environments:
   - `PAGES_DBDC_STUDIO_ACCOUNT_ID`: the Cloudflare account ID.
   - `PAGES_DBDC_STUDIO_API_TOKEN`: the Pages API token.
5. Run the main workflow once, then add the custom domains: `dbdc.studio` to `dbdc-studio`, `stable.dbdc.studio` to
   `dbdc-studio-stable`, `dev.dbdc.studio` to `dbdc-studio-dev` and `coverage.dbdc.studio` to `dbdc-studio-coverage`.
6. Add `https://dbdc.studio`, `https://stable.dbdc.studio` and `https://dev.dbdc.studio` to the CORS policy of the R2
   bucket behind `get.dbdc.studio` (see `bootstrap_setup.md`), so the app can read the release manifests.

## Routing and headers

A deployment without a top-level `404.html` is a single-page app on Pages: unknown paths are served by `index.html`,
files under `/static/` directly. `static/404.html` makes missing static assets a real 404.

`packages/dbdc-studio-app/_headers` is part of `//packages/dbdc-studio-app:pages`:

- `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp` and
  `Document-Isolation-Policy: isolate-and-require-corp` everywhere. The embedded Hyper of hyperdb-wasm is a threaded
  Wasm build with shared memory and needs `SharedArrayBuffer`, which requires cross-origin isolation.
- WebAssembly is pre-compressed: the `pages` build compresses every emitted `.wasm` with Brotli (`precompressWasm` in
  `packages/dbdc-studio-app/vite.config.tpl.ts`), hyperdb-wasm ships its module as `.br` already (the raw file is above
  the 25 MiB limit of Pages). The `.br` files are served with `Content-Encoding: br` and `Content-Type:
  application/wasm`.
- Fingerprinted assets are immutable for a year, the entrypoints revalidate.

The browser tests (`//packages/dbdc-studio-app:test_*`) serve the bundle with the same `_headers`
(`test/static_server.mjs`) and fail if the page is not cross-origin isolated.

## Verification

```bash
curl -I https://dbdc.studio/
curl -I https://dbdc.studio/static/assets/<fingerprinted-hyperdb-wasm>.br
curl -I https://dbdc.studio/static/wasm/<fingerprinted-core-wasm>.br
curl -sI -H 'Origin: https://dbdc.studio' https://get.dbdc.studio/latest.json | grep -i access-control
```

The responses need the three isolation headers, the `.br` responses `Content-Encoding: br` and `Content-Type:
application/wasm`. The same for `stable.` and `dev.`. Open the site: both checks of the page have to turn green.

## dev.dbdc.studio

`dev` is a pointer, not a branch to merge into: `git push -f origin <commit>:dev` deploys that commit to
`dev.dbdc.studio` and publishes the desktop app of the channel `dev`. A run publishes only while its commit is still
the tip of `dev`.
