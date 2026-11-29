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
| `MACOS_STORE_ISSUER_ID` | App Store Connect issuer ID | same as DashQL |
| `MACOS_STORE_KEY_ID` | App Store Connect key ID | same as DashQL |
| `MACOS_STORE_KEY` | content of the `.p8` | same as DashQL |
| `MACOS_UPDATE_SIGNING_KEY` | minisign secret key | **new**, `build_signing.md` |
| `MACOS_UPDATE_SIGNING_SECRET` | its password | **new** |
| `PAGES_DBDC_STUDIO_ACCOUNT_ID` | Cloudflare account ID | Cloudflare |
| `PAGES_DBDC_STUDIO_API_TOKEN` | API token, Pages: Edit | Cloudflare |
| `R2_DBDC_STUDIO_GET_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` | Cloudflare R2 |
| `R2_DBDC_STUDIO_GET_ACCESS_KEY_ID` | S3 token of the bucket | Cloudflare R2 |
| `R2_DBDC_STUDIO_GET_SECRET_ACCESS_KEY` | S3 token of the bucket | Cloudflare R2 |
| `RENOVATE_APP_ID` | the Renovate app of DashQL | same as DashQL |
| `RENOVATE_APP_PRIVATE_KEY` | its private key | same as DashQL |

- [ ] Renovate: install the GitHub App `dashql-renovate` on `ankoh/dbdc-studio` too. `renovate.yml` uses its identity
      (`dashql-renovate[bot]`, user id 203421728). With an app of its own, change `RENOVATE_USERNAME`,
      `RENOVATE_GIT_AUTHOR` and the login in the `if` of the job.

## Cloudflare

- [ ] Zone `dbdc.studio` active in the account.
- [ ] Pages, see `deploy_cloudflare_pages.md`: Direct Upload projects `dbdc-studio`, `dbdc-studio-stable`,
      `dbdc-studio-dev`, `dbdc-studio-coverage` (production branch `main`) with the custom domains `dbdc.studio`,
      `stable.dbdc.studio`, `dev.dbdc.studio`, `coverage.dbdc.studio`.
- [ ] R2 bucket `dbdc-studio-get` with the custom domain `get.dbdc.studio`.
- [ ] An R2 API token (Object Read & Write) for the bucket, its endpoint, key id and secret go to the `R2_DBDC_STUDIO_GET_*`
      secrets.
- [ ] CORS policy of the bucket, so the web app can read the release manifests:

```json
[
    {
        "AllowedOrigins": ["https://dbdc.studio", "https://stable.dbdc.studio", "https://dev.dbdc.studio"],
        "AllowedMethods": ["GET", "HEAD"],
        "AllowedHeaders": ["*"],
        "MaxAgeSeconds": 3600
    }
]
```

## Apple

- [ ] Nothing new for the Developer ID and notarization: the DashQL team, the same secrets.
- [ ] A new minisign update key pair, its public key in `packages/dbdc-studio-native/src/updates.rs`, see
      `build_signing.md`. Until it is in place, the packages are built and signed, but have no update feed and the
      desktop release fails with "the macOS package has no feed".

## The first run

1. Push `main` with the tag: **Main** builds, tests, runs the coverage, deploys `dbdc.studio` and
   `coverage.dbdc.studio` and publishes the desktop release of `latest` to `get.dbdc.studio`.
2. `git push -f origin main:dev`: **Dev** deploys `dev.dbdc.studio` and the channel `dev`.
3. `git tag v0.0.1 && git push origin v0.0.1`: **Tag** deploys `stable.dbdc.studio` and the channel `stable`.

Check: `https://dbdc.studio` shows both checks green, `https://get.dbdc.studio/latest.json` names the release, the
DMG installs, opens and shows both checks green, `spctl --assess --type execute "/Applications/DBDC Studio.app"`
accepts it.
