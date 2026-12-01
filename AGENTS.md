# AGENTS

Guidance for coding agents. Paths are relative to `docs/` unless they start with `packages/`, `tools/` or `.github/`.

DBDC Studio is the unofficial client for Database.com (dbdc). It is derived from DashQL (`../dashql`) and consumes
DashQL as npm packages (`@akohn/dashql`, `@akohn/dashql-react`) together with `hyperdb-wasm`. Logic that belongs into
DashQL goes into DashQL, not here.

## Read first

- `agents/build_bazel_targets.md`: always, before building or testing. Every build, test and lint is a Bazel target;
  don't call pnpm, tsc, vite or cargo directly (except `pnpm install` to update the lockfile).

## Index

- Layout: `packages/dbdc-studio-app` (the web app and the bundle of the native host), `packages/dbdc-studio-native`
  (the Tauri host for macOS and iOS), `packages/dbdc-studio-slack` (the Slack app, a Cloudflare Worker, see
  `design/slack.md`), `packages/dbdc-studio-mcp` (the MCP server with an MCP App for ChatGPT, a Cloudflare Worker, see
  `design/mcp.md`), `packages/dbdc-studio-worker-common` (what the two Workers share: the login at an org, the token
  store), `misc/logo` (the icons of macOS, iOS and the favicons, see its `README.md`),
  `tools/pack` (publishes the desktop releases to get.dbdc.studio)
- Build and release: `misc/build_bazel_cache.md` (remote cache), `misc/build_signing.md` (macOS signing and the update
  key), `misc/ios_signing.md` (the iOS apps and TestFlight), `misc/deploy_cloudflare_pages.md` (deploying dbdc.studio,
  stable., dev., coverage.), `misc/bootstrap_setup.md` (the external setup of GitHub, Cloudflare and Apple)
- App sources: `packages/dbdc-studio-app/src` keeps the layout of `packages/dashql-app/src` of DashQL, its files were
  copied from DashQL commit `5d2357e5d` and trimmed, see `NOTICE`; the npm packages are newer. Compare with
  `git -C ../dashql show 5d2357e5d:packages/dashql-app/src/<path>`. Only the console and the shell of a workbook, no
  feed, dashboard, dataflow, agent or clouds. `src/app/rail_pages.ts` lists the pages, `src/service` holds the service
  pages (mocks, `wip/mocks.md`).
- Native host: `../dashql/docs/design/tauri_origin.md` explains why the host serves the app from loopback HTTPS with a
  pinned certificate instead of the custom scheme of Tauri.

## Third-party notices

`NOTICE` lists vendored third-party code and assets with their licenses. Add an entry when you vendor something, and
remove it when that code is deleted.
