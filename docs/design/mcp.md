# MCP

An MCP server for ChatGPT (and other hosts of MCP Apps): the tool `run_query` runs a SQL query on Database.com **as
the signed-in user** and shows the result in a view, the same embed that the Slack side panel shows. Derived from the
embed probe of DashQL (`../dashql/packages/dashql-mcp`), which frames its embed without a login; this one adds the
sign-in, like the Slack app does (`slack.md`).

Status (2026-12-01): the Worker of dev is deployed on `mcp.dbdc.studio/dev` and reads ChatGPT's client metadata
document; the DNS record of `mcp.dbdc.studio`, the callback URL in the connected app and a try in ChatGPT are missing.
Tests: `bazel test //packages/dbdc-studio-mcp:all` (a fake org and client, a KV in memory).

## The parts

| Part | Where | What it does |
|------|-------|--------------|
| The Worker | Cloudflare Workers, `mcp.dbdc.studio/dev/*` and `mcp.dbdc.studio/.well-known/*`, `packages/dbdc-studio-mcp` | The MCP endpoint, the OAuth server of the client, the sign-in at the org, the refresh tokens |
| The view | the resource `ui://dbdc-studio/query.html` of the Worker (`src/view.ts`) | Takes the embed URL from the tool result and frames it |
| The embed | Cloudflare Pages, `dev.dbdc.studio/embed`, `src/embed` of the app | The same as for Slack: runs the query on the Hyper of Data Cloud with the user's token, shows the result from hyperdb-wasm |
| The connected app | the org | Lets the Worker sign users in with PKCE and refresh their tokens; needs the callback URL of the MCP Worker |

The Worker shares the requests to the org (`salesforce.ts`), the encrypted store (`kv.ts`), the keys (`crypto.ts`) and
the pages with the Slack Worker: `packages/dbdc-studio-worker-common`.

## The flow

```
ChatGPT ── initialize, tools/list, resources/read ─▶ Worker   no token needed
ChatGPT ── tools/call run_query, no token ────────▶ Worker ── isError, _meta["mcp/www_authenticate"]
  ChatGPT reads /.well-known/oauth-protected-resource[/dev/mcp] → authorization server https://mcp.dbdc.studio/dev
  ChatGPT reads /.well-known/oauth-authorization-server/dev, client id https://chatgpt.com/oauth/client.json (CIMD)
  user ── GET /dev/authorize (client, redirect, PKCE, resource) ─▶ Worker: fetches the client's metadata document,
         a page that asks for the org, the consumer key and the database
  user ── POST /dev/authorize ─▶ Worker ── 302 ─▶ org /services/oauth2/authorize (PKCE, LOGIN_SCOPES)
  org ── 302 /dev/oauth?code ──▶ Worker ── code → core tokens → /services/a360/token → Data Cloud JWT
                                          keeps the refresh token as a grant; 302 to ChatGPT with code, state, iss
  ChatGPT ── POST /dev/token (code, verifier) ─▶ Worker: access token (1 h) and refresh token of the Worker
ChatGPT ── tools/call run_query, Bearer ─────────▶ Worker ── refresh → exchange (cached) →
  result: text and structuredContent with the query link, _meta.embedUrl = link#hyper=<origin>&token=<JWT>
the view ── iframe ─▶ dev.dbdc.studio/embed: removes the fragment, POSTs the SQL to <hyper>/api/v3/query
```

The model sees the query, the org, the database and the query link without a token, the link also unfurls in Slack.
It doesn't see the rows: the query runs in the browser, after the tool has answered. `_meta` of a tool result goes to
the view only (Apps SDK reference: "Delivered only to the component. Hidden from the model."), so the Data Cloud JWT is
there and nowhere else. The view reads it from `ui/notifications/tool-result` of MCP Apps, and from
`window.openai.toolResponseMetadata` of ChatGPT, whichever comes first.

Why the view frames the embed instead of running Hyper itself: the host renders the view in a sandboxed frame of its
own origin that sends no isolation headers, so it has no `SharedArrayBuffer`. The embed, a frame of `dev.dbdc.studio`
inside it, isolates itself with Document-Isolation-Policy (Chromium 137+), see
`../dashql/docs/design/document_isolation_policy.md`. The resource declares the app's origin in
`_meta.ui.csp.frameDomains`; by DashQL's notes, ChatGPT lets a view frame only origins of the registrable domain of the
MCP server, which is why the server is on `dbdc.studio` too. The embed lists `https://chatgpt.com` and
`https://*.web-sandbox.oaiusercontent.com` in its `frame-ancestors` (`packages/dbdc-studio-app/_headers`).

## The OAuth server

ChatGPT's requirements (developers.openai.com/apps-sdk/build/auth, read 2026-12-01) and how the Worker meets them:

| Requirement | The Worker |
|-------------|------------|
| Protected resource metadata, `resource` and `authorization_servers` | `/.well-known/oauth-protected-resource/dev/mcp` (RFC 9728) and at the root, which ChatGPT asks |
| Authorization server metadata (RFC 8414) | issuer `https://mcp.dbdc.studio/dev`, at `/.well-known/oauth-authorization-server/dev` and `/dev/.well-known/oauth-authorization-server` |
| PKCE with S256 | required, `plain` is refused |
| Client ID Metadata Documents or DCR | both: a client id that is an https URL is fetched (`client_id` must name itself, `redirect_uris`); `/dev/register` signs the registration into the client id, nothing is stored |
| `iss` in every authorization response (RFC 9207) | every redirect to the client, errors included, so ChatGPT uses its stable redirect `https://chatgpt.com/connector_platform_oauth_redirect` |
| `resource` (RFC 8707) | must be the MCP endpoint if sent; it is the audience of the tokens |
| `token_endpoint_auth_method` | `none`: public clients with PKCE |
| The sign-in prompt | `securitySchemes` (`oauth2`, scope `query`) on the tool and in its `_meta`, and a result with `_meta["mcp/www_authenticate"]` without a token |

Redirect URIs must be on `CLIENT_REDIRECT_HOSTS` (`chatgpt.com,claude.ai,claude.com` for dev) or on the loopback.
Without a list, anyone could register a client that redirects to their own site and send a user a sign-in link; the
page names the client and the host it returns to, but a list is safer while the only clients are known.

The tokens of the Worker are values that it signs (HMAC, the `sign` key of `TOKEN_SECRET`), not JWTs and not stored:

| Token | Claim | Lifetime |
|-------|-------|----------|
| access token | grant, client, resource, expiry | 1 hour |
| refresh token | grant, client, resource | as long as the grant; not rotated |
| client id of `/register` | redirect URIs, name | forever |

A token names a grant by its random id and carries nothing of Salesforce. Every request checks that the grant is still
there, so deleting a grant revokes its tokens at once.

The form of the authorize page is bound to the browser that opened it: the page sets a `SameSite=Lax` cookie with a
random value that the signed request carries too, so another site can't send the form for the user. Its CSP has
`form-action 'self' https:`, the answer redirects to the org. A cookie remembers the org, the consumer key and the
database of the last sign-in to fill in the form.

## What the Worker keeps

Workers KV, binding `TOKENS`, a namespace of its own, every value encrypted like the Slack Worker's (HKDF salt
`dbdc-studio-mcp`). See `src/store.ts`.

| Record | Holds | Lifetime |
|--------|-------|----------|
| `grant:<id>` | org, consumer key, database, Salesforce refresh token, identity URL, client | 90 days after the last refresh of the client; deleted when a refresh at the org fails with `invalid_grant` |
| `dc:<id>` | Data Cloud JWT, its origin and expiry | until 5 minutes before it expires |
| `login:<nonce>` | the PKCE verifier of the org's login and the client's request | 10 minutes, read once |
| `code:<hash>` | the grant, client, redirect URI and PKCE challenge of a code | 5 minutes, read once |

Every sign-in makes a new grant; ChatGPT holds one per connection. KV is eventually consistent: a code read twice in
two locations within a minute could be exchanged twice, but only with the client's verifier.

## Setup of dev

1. **The connected app**: the one of the Slack app (`slack.md`) works, with a second callback URL
   `https://mcp.dbdc.studio/dev/oauth`. Same scopes (`api`, `cdp_query_api`, `refresh_token`), PKCE, no secret.
2. **DNS**, once: `AAAA mcp 100::` in the zone `dbdc.studio`, proxied.
3. **KV**: `wrangler kv namespace create dbdc-studio-mcp-dev-tokens` in `packages/dbdc-studio-mcp`, its id into
   `wrangler.jsonc`.
4. **Deploy**: `wrangler deploy --env dev` in `packages/dbdc-studio-mcp`, then `wrangler secret put TOKEN_SECRET --env
   dev` with `openssl rand -base64 48`. The route `mcp.dbdc.studio/.well-known/*` goes to the dev Worker: a route
   can't pick a channel below `/.well-known/`, so stable and latest will need one Worker that answers for all
   channels there.
5. **The embed**: `dev.dbdc.studio` serves the commit of the pointer `dev` and needs the `frame-ancestors` with ChatGPT.
6. **Check**: `curl https://mcp.dbdc.studio/dev/health`, and
   `curl https://mcp.dbdc.studio/.well-known/oauth-authorization-server/dev`.

## Trying it in ChatGPT

In ChatGPT on the web in Chrome: Settings → Apps & Connectors → Advanced → Developer mode, then create an app with the
MCP URL `https://mcp.dbdc.studio/dev/mcp` and authentication OAuth. ChatGPT reads the metadata; pick the client
metadata document (CIMD) if it asks. Then ask it to run a query on Database.com: the tool asks for the sign-in, the
page asks for the org and the consumer key, then the org's login. After that, the view shows the embed with the result.

The engine runs only in Chromium; the macOS app of ChatGPT probably renders views in WebKit, where the embed says that
it can't run Hyper.

## When nothing shows

`wrangler tail --env dev --format json`.

| What you see | Cause |
|--------------|-------|
| ChatGPT can't create the app, "no authorization server" | the metadata isn't reachable: DNS, the route of `/.well-known/*` |
| "Unknown client" on the sign-in page | the client's metadata document couldn't be read, or its `client_id` differs from its URL |
| "Unknown redirect" | the redirect URI isn't one the client registered, or isn't on `CLIENT_REDIRECT_HOSTS` |
| `redirect_uri_mismatch` on the org's page | the callback URL `https://mcp.dbdc.studio/dev/oauth` is missing in the connected app |
| ChatGPT reports a failed sign-in after the org | the token request failed: `wrangler tail` shows it; or ChatGPT wanted another `iss` |
| the view says "The host blocked frame-src …" | ChatGPT didn't grant `frameDomains` for `dev.dbdc.studio` |
| an empty frame | the embed refused the frame: its `frame-ancestors` lacks the host of the view; the browser console names it |
| the embed says the client can't run Hyper | no Document-Isolation-Policy in the nested frame: Safari, the macOS app, or the host's frame withholds it |
| "Database.com refused the token" | the refresh or the exchange failed, see the table of `slack.md` |

The other rows of `slack.md` (scopes, JWT-based tokens, CORS of the Hyper endpoint) hold here too.

## Open

- Try it in ChatGPT: the host of the view, whether ChatGPT grants `frameDomains` and the nested frame gets
  Document-Isolation-Policy, whether `_meta` arrives in `ui/notifications/tool-result`, the exact sandbox host for
  `frame-ancestors`.
- A tool that returns the rows to the model: the Worker would run the query on Hyper itself and read the Arrow result.
- `_meta.ui.domain`, needed to submit the app.
- stable and latest channels, with one Worker for `/.well-known/*`.
- Claude.ai as a second host.
