# External setup

What has to exist outside of the repository before the pipelines of `.github/workflows/` work. It mirrors the setup of
DashQL; the names are those of the workflows.

## GitHub (`ankoh/dbdc-studio`)

- [ ] Push `main` and a first tag: `git tag v0.0.0 && git push origin main v0.0.0`. The `version` job of
      `build_trusted.yml` runs `git describe --tags --long` and fails without a tag.
- [ ] Create the pointer `dev`: `git push origin main:dev` (later `git push -f origin <commit>:dev`).
- [ ] Branch protection of `main`: require the checks **Linux Fastbuild** and **Linux Release**.
- [ ] Environments: `cloudflare-pages`, `cloudflare-pages-stable`, `cloudflare-pages-dev`, `cloudflare-pages-coverage`.
- [ ] Actions: allow reusable workflows of the repository. The jobs use `ubuntu-26.04` and `macos-26` runners.
- [ ] Secrets:

| Secret | Value | Source |
|---|---|---|
| `BAZEL_CACHE_MTLS_CA` | CA of the cache, base64 PEM | same as DashQL, `build_bazel_cache.md` |
| `BAZEL_CACHE_MTLS_CLIENT_CERT` | client certificate, base64 PEM | same as DashQL |
| `BAZEL_CACHE_MTLS_CLIENT_KEY` | client key, base64 PEM | same as DashQL |
| `MACOS_DEVELOPER_ID_APPLICATION_BASE64` | Developer ID p12, base64 | same as DashQL, `build_signing.md` |
| `MACOS_DEVELOPER_ID_APPLICATION_SECRET` | password of the p12 | same as DashQL |
| `MACOS_STORE_ISSUER_ID` | App Store Connect issuer ID | the team of DashQL |
| `MACOS_STORE_KEY_ID` | App Store Connect key ID | **new**, a key of its own, `ios_signing.md` |
| `MACOS_STORE_KEY` | content of the `.p8` | **new** |
| `IOS_DISTRIBUTION_BASE64` | Apple Distribution p12 (`-legacy`), base64 | **new**, a certificate of its own, `ios_signing.md` |
| `IOS_DISTRIBUTION_SECRET` | password of the p12 | **new** |
| `IOS_APP_STORE_PROFILE_BASE64` | App Store profile of `studio.dbdc`, base64 | **new**, `ios_signing.md` |
| `IOS_APP_STORE_PROFILE_DEV_BASE64` | App Store profile of `studio.dbdc.dev`, base64 | **new** |
| `MACOS_UPDATE_SIGNING_KEY` | minisign secret key | **new**, `build_signing.md` |
| `MACOS_UPDATE_SIGNING_SECRET` | its password | **new** |
| `PAGES_DBDC_STUDIO_ACCOUNT_ID` | Cloudflare account ID | Cloudflare |
| `PAGES_DBDC_STUDIO_API_TOKEN` | API token, Pages: Edit | Cloudflare |
| `R2_DBDC_STUDIO_GET_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` | Cloudflare R2 |
| `R2_DBDC_STUDIO_GET_ACCESS_KEY_ID` | S3 token of the bucket | Cloudflare R2 |
| `R2_DBDC_STUDIO_GET_SECRET_ACCESS_KEY` | S3 token of the bucket | Cloudflare R2 |
| `RENOVATE_APP_ID` | the App ID of the GitHub App `dbdc-renovate` | GitHub |
| `RENOVATE_APP_PRIVATE_KEY` | a private key of the app (`.pem`) | GitHub |

- [x] Renovate: the private GitHub App `dbdc-renovate`, installed on `ankoh/dbdc-studio` only. `renovate.yml` uses its
      identity, `dbdc-renovate[bot]` with the user id 362663299. Its permissions are those that Renovate documents for
      self-hosting: Administration read, Checks, Commit statuses, Contents, Issues, Pull requests and Workflows
      read/write, Dependabot alerts read.

## Cloudflare

- [ ] Zone `dbdc.studio` active in the account.
- [ ] Pages, see `deploy_cloudflare_pages.md`: Direct Upload projects `dbdc-studio`, `dbdc-studio-stable`,
      `dbdc-studio-dev`, `dbdc-studio-coverage` (production branch `main`) with the custom domains `dbdc.studio`,
      `stable.dbdc.studio`, `dev.dbdc.studio`, `coverage.dbdc.studio`.
- [ ] R2 bucket `dbdc-studio-get` with the custom domain `get.dbdc.studio`.
- [ ] An R2 API token (Object Read & Write) for the bucket, its endpoint, key id and secret go to the `R2_DBDC_STUDIO_GET_*`
      secrets.
- [ ] CORS policy of the bucket, so the web app can read the release manifests:

`dbdc-studio-get` (as `dashql-get`) allows GET and HEAD from the sites, the dev server and the loopback origins of the
native host:

```
https://dbdc.studio  https://stable.dbdc.studio  https://dev.dbdc.studio  https://get.dbdc.studio
https://dbdc-studio.pages.dev  http://localhost:9103  http://127.0.0.1:9103
https://127.0.0.1:43170  https://127.0.0.1:43171
```

`dbdc-studio-data` (behind `data.dbdc.studio`, as `dashql-data`) allows the same origins with `data.dbdc.studio`
instead of `get.dbdc.studio`, the request header `Range`, exposes `Content-Range`, `Content-Length`, `Accept-Ranges`
and `ETag`, and caches the preflight for an hour.

## Apple

- [ ] The Developer ID is the one of DashQL, the same secrets. Notarization uses the API key of DBDC Studio
      (`MACOS_STORE_*`, `ios_signing.md`).
- [ ] iOS, see `ios_signing.md`: the App IDs `studio.dbdc` and `studio.dbdc.dev`, their App Store profiles, the app
      records DBDC Studio and DBDC Studio Dev in App Store Connect, their internal TestFlight groups, the `IOS_*`
      secrets.
- [x] A new minisign update key pair (key id 375F42A21C8A6906), its public key in
      `packages/dbdc-studio-native/src/updates.rs`, see `build_signing.md`.

## The first run

1. Push `main` with the tag: **Main** builds, tests, runs the coverage, deploys `dbdc.studio` and
   `coverage.dbdc.studio` and publishes the desktop release of `latest` to `get.dbdc.studio`.
2. `git push -f origin main:dev`: **Dev** deploys `dev.dbdc.studio` and the channel `dev`. Both runs also upload
   their iOS build to TestFlight (DBDC Studio, DBDC Studio Dev).
3. `git tag v0.0.1 && git push origin v0.0.1`: **Tag** deploys `stable.dbdc.studio` and the channel `stable`.

Check: `https://dbdc.studio` shows both checks green, `https://get.dbdc.studio/latest.json` names the release, the
DMG installs, opens and shows both checks green, `spctl --assess --type execute "/Applications/DBDC Studio.app"`
accepts it.
