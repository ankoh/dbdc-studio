# Building, Testing, and Verifying with Bazel

**All building, testing, and verification is done through Bazel targets.** Do not invoke `npx tsc`, `vite`,
`pnpm run …`, `cargo build` or `cargo test` directly. `pnpm install` is the exception: it updates `pnpm-lock.yaml`,
which Bazel reads (`npm_translate_lock` in `MODULE.bazel`).

```bash
bazel build //...                                        # everything; the macOS targets are skipped on Linux
bazel test //... --test_tag_filters=-chromium,-firefox,-webkit   # the tests without a browser
bazel test //packages/dbdc-studio-app:all                # the app, browser tests included
pnpm dev                                                 # the dev server on http://localhost:9103 under ibazel
```

## Targets

| Target | Purpose |
|---|---|
| `//packages/dbdc-studio-app:pages` | The web app for Cloudflare Pages (`pages_deploy/`) |
| `//packages/dbdc-studio-app:native_bundle` | The web app as the renderer of the native host (`native_deploy/`) |
| `//packages/dbdc-studio-app:dev` | The Vite dev server, run by `pnpm dev` |
| `//packages/dbdc-studio-app:tsc_typecheck_test` | The type check of the app (`bazel build :tsc` alone checks nothing) |
| `//packages/dbdc-studio-app:eslint_test` | ESLint of the app, `--max-warnings=0` |
| `//packages/dbdc-studio-app:test_chromium`, `:test_firefox`, `:test_webkit` | The page tests of `test/browser_page_tests.mjs` in a browser: the startup, the console and the shell on the embedded Hyper, a Database.com connection on the mock, the chrome, the narrow layout, OAuth and the service pages. `--test_env=DBDC_STUDIO_PAGE_TESTS=app_console,shell` runs some of them, screenshots go to the undeclared outputs |
| `//packages/dbdc-studio-app:coverage_chromium` | The line coverage of the app sources (manual), for coverage.dbdc.studio |
| `//packages/dbdc-studio-native:app` | The native host (Tauri, macOS only) |
| `//packages/dbdc-studio-native:run` | The native host with the native bundle |
| `//packages/dbdc-studio-native:run_dev` | The native host on the dev server of `pnpm dev` |
| `//packages/dbdc-studio-native:mac_package` | The universal macOS package in `dist/native/`, signed and notarized with `CSC_NAME` and `APPLE_API_*`, see `docs/misc/build_signing.md` |
| `//packages/dbdc-studio-native:run_ios_sim` | The native host in the iOS simulator, its output in the terminal (macOS with Xcode and an iOS 27.0+ runtime). `DBDC_STUDIO_IOS_SIMULATOR=<udid or name>` picks the simulator |
| `//packages/dbdc-studio-native:ios_sim_smoke_test` | The startup of the app reports both checks ok in the iOS simulator (manual; quit the macOS app first, the simulator shares port 43170 with the Mac) |
| `//packages/dbdc-studio-native:ios_package` | The signed `.ipa` for TestFlight in `dist/ios/`, `-- --build-number <n> --profile <p> --identity <i>`, see `docs/misc/ios_signing.md` |
| `//misc/logo:app_icon_icns`, `:app_icon_icns_dev` | The `.icns` of DBDC Studio and DBDC Studio Dev, see `misc/logo/README.md` |
| `//misc/logo:app_icon_testflight`, `:app_icon_testflight_dev`, `:app_icon_ios_sim`, `:app_icon_ios_sim_dev` | The icons of iOS: the PNGs of TestFlight and the catalogs compiled for the simulator (macOS only) |
| `//misc/logo:favicons` | `favicon.svg`, `favicon.ico` and `apple-touch-icon.png` of the app |
| `//packages/dbdc-studio-slack:test`, `:tsc_typecheck_test`, `:eslint_test` | The Slack app (a Cloudflare Worker): its events, logins and token store in Node against a fake Slack and org, the type check against the WebWorker lib. Wrangler deploys it, see `docs/design/slack.md` |
| `//packages/dbdc-studio-mcp:test`, `:tsc_typecheck_test`, `:eslint_test` | The MCP server (a Cloudflare Worker): its OAuth server, the sign-in at a fake org and `run_query` in Node, the type check against the WebWorker lib. Wrangler deploys it, see `docs/design/mcp.md` |
| `//packages/dbdc-studio-worker-common:tsc_typecheck_test`, `:eslint_test` | The modules that the Slack and MCP Workers share, tested by their tests |
| `//tools/pack:pack` | The release tool: `publish` uploads the macOS package and the update manifests to get.dbdc.studio, `vacuum` removes expired releases, `coverage-badge` renders the coverage badge |
| `//bazel:eslint_fix` | ESLint with `--fix` on the workspace |

`mac_package`, `ios_package`, `run`, `run_dev`, `run_ios_sim` and `pack` produce their outputs when they run: use
`bazel run`. `:app_ios_sim` and `:app_ios` build the app for the simulator and for devices, each in a configuration of
its own (`//bazel/platforms:aarch64_ios_sim`, `:aarch64_ios`), so they don't evict the macOS outputs.

## Versions

`bazel/versioning.bzl` turns `git describe --tags --long` into `@dbdc_studio_version//:version.env`. A tagged commit
is the version of the tag, any other build a prerelease of the next patch named after its channel
(`DBDC_STUDIO_CHANNEL`: `latest` for main, `dev` for dev, `stable` for tags), e.g. `0.0.1-latest.12.g1a2b3c4d`. CI
describes the commit once per run and passes `DBDC_STUDIO_GIT_DESCRIBE` to every job.

## The dev server

`pnpm dev` runs `//packages/dbdc-studio-app:dev` under ibazel in an output base of its own
(`~/.cache/bazel/dbdc-studio-dev`), so it doesn't invalidate the analysis cache of other builds.
