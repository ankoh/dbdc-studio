# DBDC studio

dbdc-studio is the inofficial client for dbdc.

It is derived from DashQL (https://github.com/ankoh/dashql, ../dashql).
DashQL is a set of libraries that allow fast reasoning about SQL in the browser.
It ships a DashQL core library @akohn/dashql and a component library @akohn/dashql-react that dbdc-studio adopts.
The engine behind DashQL is an embedded version of hyper that also forms a central pillof dbdc-studio.

## DashQL vs Dbdc studio?

DashQL provides a novel way reason about shareable workbooks.
It follows the pure mentalitiy of everything being SQL, deriving things like dataflow and dashboards based on SQL doccomments.
DBDC studio aims to provide a more conservative interface of a Database.com database service.
As such, aggressive new concepts shall move slightly to the background.

## First steps


- We need a scaffold for dbdc studio.
- Adopt the general project structure of dashql.
- We want to set up publishing to dbdc.studio, stable.dbdc.studio and dev.dbdc.studio the same way we publish dashql
- We want to package a MacOS application and provide it through get.dbdc.studio
- We still need to configure the environments like GitHub actions and cloudflare to mimick what we configured with dashql
- The first goal should be to configure all ci/cd with a simple example application of dbdc studio that proves the execution of hyperdb-wasm and has a simple dashql-core interaction

## Status (2026-11-29)

The scaffold is in place, verified locally on Linux. Open: the external setup and the first CI runs, see
`docs/misc/bootstrap_setup.md`.

- `packages/dbdc-studio-app`: the app (2026-11-30): the shell of the dbcom flavor of DashQL, the workbooks with their
  console and shell, Database.com and embedded Hyper connections, and the service pages as mocks (`docs/wip/mocks.md`).
  Formerly the proof page. Its browser tests pass in Chromium, Firefox and WebKit.
- `packages/dbdc-studio-native`: the Tauri host for macOS on loopback HTTPS with a pinned certificate (port 43170).
  Not yet built on a Mac. The update key is still to be generated (`docs/misc/build_signing.md`).
- `tools/pack`: publishes the macOS releases to get.dbdc.studio (R2 bucket `dbdc-studio-get`).
- `.github/workflows`: ported from DashQL without the core Wasm, npm, Electron and agent jobs.
