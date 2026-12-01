# Slack

A query link posted in Slack becomes a Work Object: a card in the message, and a side panel that runs the query on
Database.com **as the viewer** and shows the result from the embedded Hyper. Derived from the Slack app of DashQL
(`../dashql/docs/design/slack_app.md`), which unfurls public links; this one adds a login per viewer.

Status (2026-11-30): the dev channel runs. The Worker is deployed on `slack.dbdc.studio/dev`, the embed on
`dev.dbdc.studio/embed`, and the login with its refresh and the exchange for a Data Cloud token work against a
Database.com org (`orgfarm-…test8.my.pc-rnd.salesforce.com`). Tests: `bazel test //packages/dbdc-studio-slack:all`
(a fake Slack, a fake org, a KV in memory); the embed was driven in Chromium against a fake Data Cloud.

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

The card is a `slack#/entities/item`: a title, "Query", "Database.com Studio", and the custom fields org, database and
SQL. An item takes no `fields` at all, not even an empty object (`error_processing_metadata`, "invalid additional
property: fields"). If Slack refuses an entity anyway, the Worker logs what Slack said (`response_metadata`) and
sends it again without the custom fields, so the card still shows.

## The flow

```
someone posts a link (or /dbdc-dev <sql>)
  Slack ── link_shared ──────────────────▶ Worker ── chat.unfurl: the card, no preview URL

a viewer clicks the card
  Slack ── entity_details_requested ─────▶ Worker  (user, trigger_id)
    no connection for (workspace, user, org, consumer key):
  Worker ── entity.presentDetails ───────▶ Slack   user_auth_required, user_auth_url = /dev/connect?s=<signed>
  viewer opens /dev/connect in a browser ─▶ Worker ── 302 ──▶ org /services/oauth2/authorize (PKCE, LOGIN_SCOPES)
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

## The login and its scopes

The login is the Web Server flow with PKCE and without a client secret. Its `scope` is `LOGIN_SCOPES` of the Worker,
`api cdp_query_api refresh_token`, not every scope of the connected app: a scope that the app adds later can't change
the token. The token request, the refresh and the exchange are the requests of the DashQL runtime
(`salesforce/api.rs`): the exchange posts `grant_type=urn:salesforce:grant-type:external:cdp`, `subject_token` and
`subject_token_type=urn:ietf:params:oauth:token-type:access_token` to `<instance_url>/services/a360/token`, nothing
else.

**The exchange needs `cdp_query_api`.** Measured on a Database.com org with `/dbdc-dev scopes` (2026-11-30), every
core token opaque:

| Scopes of the login | Refresh token | Exchange | Exchange after a refresh |
|---------------------|---------------|----------|--------------------------|
| `api cdp_api` | no | `invalid_scope: the requested scope is not allowed` | |
| `api cdp_api refresh_token` | yes | `invalid_scope` | `invalid_scope` |
| `api cdp_query_api` | no | ok, a JWT for `g-….pc-rnd.c360a.salesforce.com`, 120 minutes | |
| `api cdp_query_api refresh_token` | yes | ok | ok |

So `refresh_token` doesn't hurt, and `cdp_api` alone isn't enough: the error names no scope, it means that the token
has none that Data Cloud takes. DashQL's setup (`../dashql/docs/misc/setup_data_cloud.md`) names `api` and `cdp_api`,
which doesn't hold for this org. The query API of Hyper requires `cdpquery` or `cdp_query_api` as well.

Other things that the exchange is known to refuse, from Salesforce's documentation: a JWT-based core token ("Issue
JSON Web Token (JWT)-based access tokens for named users" of the connected app; the diagnosis shows the format), and an
org whose Data Cloud Setup was never opened (no `instance_url`). The exchange takes no `scope` of its own, and the
refresh grant of Salesforce takes none either: the scopes of a token are the scopes of its login.

A Data Cloud token has no refresh token of its own. Offline access is the Salesforce refresh token, refreshed and
exchanged again whenever the cached Data Cloud token is about to expire. The refresh token lives as long as the
refresh token policy of the connected app allows, or until it is revoked; then the viewer connects again.

The alternative for orgs that don't want refresh tokens is JWT Bearer: the login only proves who the viewer is, and the
Worker signs an assertion per click with a key whose certificate the connected app holds, for users that an admin
pre-authorized. Not built.

## What the Worker keeps

Workers KV, binding `TOKENS`, every value encrypted with AES-GCM under a key from `TOKEN_SECRET` (HKDF), with the
record name as additional data. See `src/store.ts`, the encryption is `kv.ts` of `packages/dbdc-studio-worker-common`,
which the MCP server shares. Nothing is in Durable Objects.

| Record | Holds | Lifetime |
|--------|-------|----------|
| `conn:<team>:<user>:<org>` | org, consumer key, refresh token, identity URL, time of connect | until a refresh fails with `invalid_grant` |
| `dc:<team>:<user>:<org>` | Data Cloud JWT, its origin and expiry | until 5 minutes before it expires |
| `default:<team>:<user>` | the org of the slash command | until replaced |
| `login:<nonce>` | PKCE verifier of a login in progress | 10 minutes, read once |

`<org>` is a hash of the origin and the consumer key; the Slack ids are in the record names in plain text. The core
access token, SQL texts, results and messages are never stored.

KV is eventually consistent, for up to a minute between locations. A connected app that rotates refresh tokens could
lose a race between two clicks at different locations; that viewer is asked to connect again. A login record that is
read twice right after its delete is harmless: the org takes a code once, and only with its verifier. Durable Objects
would remove both at the cost of more setup.

`TOKEN_SECRET` is 48 random bytes that only the Worker and a password manager know. Changing it makes every record
unreadable: every viewer connects again, and open connect links stop working. That is also the answer to a leak,
together with revoking the grants in the org.

The connect link is signed with HMAC (same secret, another HKDF key) and names the Slack workspace, user and org; it
expires after 30 minutes. Someone who gets another user's connect link and logs in with it connects *their own* login
to that Slack user. Slack shows the link only to the viewer.

## Share on Slack in the app

The bar of a workbook has **Share on Slack** (`src/workbook/views/share_on_slack_button.tsx`): it copies the query link
of the selected script, to be pasted into a message. It is enabled for a script on a Database.com connection, whose
params name the org (`instanceUrl`), the consumer key, the database and the login hint of the link. The text is the
text of the editor as it is, also when it wasn't run; the title is the name of the script. `src/embed/query_link.ts`
writes the parameters in the order of the Worker, so the copied link is already the normalized one, and the link
origin is `slack.linkOrigin` of `static/config.json` (`https://dev.dbdc.studio` while there is only the Slack app of
dev). The page test `dbcom_connection` copies the link of a script on the mock of Database.com.

## The slash command

- `/dbdc-dev connect <org url> <consumer key> [database]`: makes the org the one of your links, answers with a connect
  link, only for you.
- `/dbdc-dev <sql>`: posts the link of the query in the channel. Slack doesn't unfurl it: an app gets no `link_shared`
  for links in its own messages, and the answer of a slash command is one. Copy the link into a message of your own
  until the command posts the Work Object itself (`chat.postMessage` with `metadata.entities`, needs `chat:write`).
  The SQL is taken as it was typed (`typedSql`): Slack escapes `&`, `<` and `>` in the text of a command, and the
  composer turns `'` into `‘ ’`, `"` into `“ ”` and `--` into `—` (Smart Quotes of macOS, Smart Punctuation of iOS).
  Both are undone, also inside string literals, and a query wrapped in `` ` `` or ```` ``` ```` is unwrapped.
- `/dbdc-dev scopes <scope> …`: logs in with exactly these scopes and shows what the org granted (scopes, opaque or JWT
  token, refresh token) and whether the exchange works, also for a refreshed token. Stores nothing, shows no token.

## The embed

`entrypoints/embed.html`, `src/embed/embed_main.tsx`: the query in the look of the app (the dbcom flavor): the dark
chrome with the wordmark of Database.com on top, below it a stage like the page card of the app with the query as
cards (the sections of the service pages), light or dark with the color scheme of the client. It runs a runtime of DashQL of its own (`embed_runtime.tsx`): the core, the
embedded Hyper of the app and the http client of the browser, no storage, workbooks, OAuth or catalog. The token of the
fragment becomes a Hyper-over-HTTP connection (`V3_HTTP`): the endpoint of the Data Cloud tenant, the token and the
tenant as `authorization` and `audience` in `metadata`, `hyper.cloud:<db>` as `lakehouse` in `attachedDatabases`,
`read_after_write_data_consistency` in `queryParameters`, what the Database.com connector of the app sets after its
login. The setup of the connection runs `select 1 as healthy`, then the query runs with `analyzeResults`.

- The query card: the title, the org, the database, the SQL.
- The run card: the progress panel of the app, and the log of the run with the steps of the embed and the lines of
  the runtime, with their times.
- The result card: the data table of the app with the plots of the columns (types, histograms, distinct values),
  computed in the embedded Hyper; sorting and search run there too.
- The error card: the message of Hyper and its details (SQLSTATE, source, the line with a caret, the position), read
  by the runtime from the status header of the failed request.

It needs cross-origin isolation (Document-Isolation-Policy in Chromium 137+: the Slack desktop client, Chrome, Edge)
and a secure context: a host on https. `_headers` gives `/embed` the `frame-ancestors` of Slack and
`Referrer-Policy: no-referrer`. The embed talks to Data Cloud from the viewer's browser: the Hyper endpoint has to
answer CORS for `https://dev.dbdc.studio` and expose `x-hyperdb-status`, as it does (2026-11-30).

## Setup of dev

1. **The connected app** (External Client App) in the org: callback URL `https://slack.dbdc.studio/dev/oauth`; at least
   the scopes of `LOGIN_SCOPES`: `api`, `cdp_query_api` (Perform ANSI SQL queries on Data Cloud data) and
   `refresh_token`/`offline_access`; Require PKCE; uncheck Require Secret for Web Server Flow **and** for Refresh Token
   Flow; leave "Issue JWT-based access tokens for named users" off; refresh token policy "valid until revoked" or a
   number of days. CORS: add `https://dev.dbdc.studio`. Open Data Cloud Setup once.
2. **DNS**, once: `AAAA slack 100::` in the zone `dbdc.studio`, proxied: Cloudflare answers for the name and the route
   hands the requests to the Worker.
3. **KV**: `wrangler kv namespace create dbdc-studio-slack-dev-tokens` in `packages/dbdc-studio-slack`, its id is in
   `wrangler.jsonc`.
4. **Deploy**: `wrangler deploy --env dev` in `packages/dbdc-studio-slack` (wrangler reads the config of the current
   folder), then `wrangler secret put TOKEN_SECRET --env dev` with `openssl rand -base64 48`.
5. **The Slack app**: Create New App → From a manifest → `manifests/dev.yaml`. Copy the Signing Secret,
   `wrangler secret put SLACK_SIGNING_SECRET --env dev`, then save the manifest again so Slack verifies the request
   URL. Install to the workspace, `wrangler secret put SLACK_BOT_TOKEN --env dev` with the `xoxb-` token.
6. **The embed**: `dev.dbdc.studio` serves the commit of the pointer `dev` (`git push -f origin <commit>:dev`).
7. **Try it**: `/dbdc-dev connect https://<my domain> <consumer key>`, open the connect link, then `/dbdc-dev select 1`
   and click the card.

## When nothing shows

`wrangler tail --env dev --format json`. The pages of `/dev/connect` and `/dev/oauth` say what the org answered, and
`/dbdc-dev scopes` tells a scope problem apart from the rest.

| What you see | Cause |
|--------------|-------|
| no card | the app isn't installed, or the link's `org` isn't on `ORG_HOST_SUFFIXES` or a parameter is invalid (the Worker ignores the link) |
| a link from `/dbdc-dev` stays a plain link | expected: an app's own messages don't unfurl. A pasted link does; Slack also unfurls a link only once for a while |
| no card, `wrangler tail` shows `chat.unfurl: error_processing_metadata` | the entity has a property Slack doesn't take; the logged `response_metadata` names it |
| a card, no Connect prompt and no panel | `entity.presentDetails` failed: `wrangler tail` shows the error; or `dev.dbdc.studio` is missing in `domain_allowlist` |
| `redirect_uri_mismatch` on the org's page | the callback URL of the connected app |
| an error of the org's login page about scopes | `LOGIN_SCOPES` asks for a scope that the connected app doesn't grant |
| "The org gave no refresh token" | the `refresh_token` scope is missing |
| `invalid_client` / "client secret required" in a refresh | Require Secret for Refresh Token Flow is still on |
| "Data Cloud token exchange failed: invalid_scope" | the token lacks `cdp_query_api`, see the table above |
| "Data Cloud token exchange failed", `format: JWT` | JWT-based access tokens are on in the connected app |
| "Data Cloud token exchange failed", another error | the user has no Data Cloud permission, or Data Cloud Setup was never opened |
| the panel says Data Cloud "could not be reached" | CORS of the Hyper endpoint for `https://dev.dbdc.studio` |
| the panel says the client can't run Hyper | no Document-Isolation-Policy: Firefox, Safari, an old desktop client |

## Open

- Verify in a real workspace that Slack sends `user` in `entity_details_requested` and that it reopens the panel
  cleanly after the login.
- The slash command posts the Work Object itself (`chat.postMessage`, `chat:write`, the bot in the channel).
- A token of at most 10 minutes in the preview URL, as Slack requires: a one-time code that the embed trades at the
  Worker, instead of the Data Cloud token of 120 minutes.
- stable and latest channels; deploying the Worker from CI; removing the records of a user who uninstalls.
