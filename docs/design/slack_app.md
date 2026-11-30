# The Slack app

A query link posted in Slack becomes a Work Object: a card in the message, and a side panel that runs the query on
Database.com **as the viewer** and shows the result from the embedded Hyper. Derived from the Slack app of DashQL
(`../dashql/docs/design/slack_app.md`), which unfurls public links; this one adds a login per viewer.

Status: built for dev, tested against a fake Slack and a fake org (`bazel test //packages/dbdc-studio-slack:all`) and
the embed in Chromium against a fake Data Cloud. The dev Worker is deployed with its KV namespace and `TOKEN_SECRET`
(2026-11-30); the DNS record, the Slack app, the connected app and an embed on dev.dbdc.studio are still to do.

## The parts

| Part | Where | What it does |
|------|-------|--------------|
| The embed | Cloudflare Pages, `dev.dbdc.studio/embed`, `src/embed` of the app | Sends the query to the Hyper of Data Cloud with the viewer's token, loads the Arrow result into hyperdb-wasm, shows and sorts it there |
| The Worker | Cloudflare Workers, `slack.dbdc.studio/dev/*`, `packages/dbdc-studio-slack` | Unfurls links, logs viewers in at their org, keeps their refresh tokens, hands the side panel a fresh Data Cloud JWT |
| The Slack app | api.slack.com, `packages/dbdc-studio-slack/manifests/dev.yaml` | The unfurl domain, the events, the slash command `/dbdc-dev`, the embed allow list |
| The connected app | the org, one per org | Lets the Worker log users in with PKCE and refresh their tokens |

## The link

```
https://dev.dbdc.studio/embed?org=<origin>&key=<consumer key>&db=<database>&sql=<base64url SQL>[&login=…][&title=…]
```

The link names a query and where it runs, never who runs it. `org` must be an https origin on `ORG_HOST_SUFFIXES` of the
Worker (`salesforce.com,force.com,database.com`); the Worker sends logins and tokens only there. `db` is the Hyper Cloud
database (`default` if missing), attached as `lakehouse` like the Database.com connector does. `login` is a login hint.
The Worker writes every link again in one order, and the hash of that normalized link is the `external_ref.id`.

## The flow

```
someone posts a link (or /dbdc-dev <sql>)
  Slack ── link_shared ──────────────────▶ Worker ── chat.unfurl: the card, no preview URL

a viewer clicks the card
  Slack ── entity_details_requested ─────▶ Worker  (user, trigger_id)
    no connection for (workspace, user, org, consumer key):
  Worker ── entity.presentDetails ───────▶ Slack   user_auth_required, user_auth_url = /dev/connect?s=<signed>
  viewer opens /dev/connect in a browser ─▶ Worker ── 302 ──▶ org /services/oauth2/authorize (PKCE)
  org ── 302 /dev/oauth?code ────────────▶ Worker ── code → core tokens → /services/a360/token → Data Cloud JWT
                                                    keeps the refresh token, encrypted; "close this tab"
    the viewer clicks the card again, with a connection:
  Worker ── refresh_token → core token → Data Cloud JWT (cached until 5 min before it expires)
  Worker ── entity.presentDetails ───────▶ Slack   preview_url = link#hyper=<Data Cloud origin>&token=<JWT>
  Slack frames the embed; it removes the fragment, POSTs the SQL to <hyper>/api/v3/query, reads the chunks
```

Why the Worker keeps a token: the login can't run in the side panel (Slack's sandbox has no popups or top navigation,
and the org's login page refuses frames), so it runs in a browser outside Slack. Slack has no API that takes the
result back, and `entity.presentDetails` needs the `trigger_id` of a click. So the token has to wait on our side
until the next click, and a refresh token makes it last beyond one session. The browser can't carry it either: the
embed's storage is partitioned under Slack, and the desktop client logs in in another browser altogether.

The embed gets only the Data Cloud JWT, never the core token: the JWT can query Data Cloud, the core token could do
anything the user can in the org. The JWT is in the fragment, which no server sees, and only in the `preview_url` of
one viewer's click, not in the card that everyone sees.

## What the Worker keeps

Workers KV, binding `TOKENS`, every value encrypted with AES-GCM under a key from `TOKEN_SECRET` (HKDF), with the
record name as additional data. See `src/store.ts`.

| Record | Holds | Lifetime |
|--------|-------|----------|
| `conn:<team>:<user>:<org>` | refresh token, identity URL | until a refresh fails with `invalid_grant` |
| `dc:<team>:<user>:<org>` | Data Cloud JWT and origin | until 5 minutes before it expires |
| `default:<team>:<user>` | the org of the slash command | until replaced |
| `login:<nonce>` | PKCE verifier of a login in progress | 10 minutes, read once |

The connect link is signed with HMAC (same secret, another HKDF key) and names the Slack workspace, user and org; it
expires after 30 minutes. Someone who gets another user's connect link and logs in with it connects *their own* login
to that Slack user. Keep the link private: Slack shows it only to the viewer.

## The slash command

- `/dbdc-dev connect <org url> <consumer key> [database]`: makes the org the one of your links, answers with a connect
  link, only for you.
- `/dbdc-dev <sql>`: posts the link of the query in the channel; Slack unfurls it like a pasted link.

## The embed

`entrypoints/embed.html`, `src/embed/embed.ts` (no React), `src/embed/hyper_http.ts`. It needs cross-origin isolation:
Document-Isolation-Policy in Chromium 137+ (the Slack desktop client and Chrome or Edge). It starts hyperdb-wasm from a
`blob:` worker with memory storage, so it also runs without an origin. It reads at most 64 MB of a result and shows the
first 1000 rows; a click on a column header sorts in the embedded Hyper (`order by <n>`), without another request.
`_headers` gives `/embed` the `frame-ancestors` of Slack and `Referrer-Policy: no-referrer`.

The embed talks to Data Cloud from the viewer's browser: the Hyper endpoint has to answer CORS for
`https://dev.dbdc.studio` and expose `x-hyperdb-status`. Without that header the embed reads only the first chunk.

## Setup of dev

1. **The connected app** (External Client App) in the org: callback URL `https://slack.dbdc.studio/dev/oauth`; scopes
   `api`, `cdp_api`, `refresh_token`/`offline_access`; Require PKCE; uncheck Require Secret for Web Server Flow **and**
   for Refresh Token Flow; refresh token policy "valid until revoked" or a number of days. CORS: add
   `https://dev.dbdc.studio`. Open Data Cloud Setup once (else `/services/a360/token` gives no `instance_url`).
2. **DNS**, once: `AAAA slack 100::` in the zone `dbdc.studio`, proxied.
3. **KV**: `wrangler kv namespace create dbdc-studio-slack-dev-tokens` in `packages/dbdc-studio-slack`, put its id into
   `wrangler.jsonc`.
4. **Deploy**: `wrangler deploy --env dev`, then `wrangler secret put TOKEN_SECRET --env dev` (`openssl rand -base64 48`).
5. **The Slack app**: Create New App → From a manifest → `manifests/dev.yaml`. Copy the Signing Secret,
   `wrangler secret put SLACK_SIGNING_SECRET --env dev`, then save the manifest again so Slack verifies the request
   URL. Install to the workspace, `wrangler secret put SLACK_BOT_TOKEN --env dev` with the `xoxb-` token.
6. **The embed**: `dev.dbdc.studio` must serve a build with `/embed` (the `dev` pointer, or `wrangler pages deploy` of
   `pages_deploy` to `dbdc-studio-dev`).
7. **Try it**: `/dbdc-dev connect https://<my domain> <consumer key>`, open the connect link, then `/dbdc-dev select 1`
   and click the card.

## When nothing shows

`wrangler tail --env dev --format json`. The pages of `/dev/connect` and `/dev/oauth` say what the org answered.

| What you see | Cause |
|--------------|-------|
| no card | the app isn't installed, or the link's `org` isn't on `ORG_HOST_SUFFIXES` or a parameter is invalid (the Worker ignores the link) |
| a card, no Connect prompt and no panel | `entity.presentDetails` failed: `wrangler tail` shows the error; or `dev.dbdc.studio` is missing in `domain_allowlist` |
| `redirect_uri_mismatch` on the org's page | the callback URL of the connected app |
| "The org gave no refresh token" | the `refresh_token` scope is missing |
| `invalid_client` / "client secret required" in a refresh | Require Secret for Refresh Token Flow is still on |
| "Data Cloud token exchange failed" | `cdp_api` scope, or the user has no Data Cloud permission |
| the panel says Data Cloud "could not be reached" | CORS of the Hyper endpoint for `https://dev.dbdc.studio` |
| the panel says the client can't run Hyper | no Document-Isolation-Policy: Firefox, Safari, an old desktop client |

## Open

- Verify in a real workspace that Slack sends `user` in `entity_details_requested`, that it reopens the panel cleanly
  after the login, and that links in an `in_channel` answer of the slash command unfurl.
- Verify the CORS of the Hyper V3 endpoint of Data Cloud from `dev.dbdc.studio`, and that it exposes `x-hyperdb-status`.
- A "Copy Slack link" action on query results in the app: the menu is `QueryResultActionMenu` of
  `@akohn/dashql-react`, so the action belongs into DashQL first.
- stable and latest channels; deploying the Worker from CI; removing the records of a user who uninstalls.
