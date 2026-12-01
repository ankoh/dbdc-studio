# dbdc-studio-mcp

The MCP server of DBDC Studio: a Cloudflare Worker on `mcp.dbdc.studio/<channel>/mcp` with one tool, `run_query`, an
MCP App whose view frames the embed of the app (`/embed`) and runs the query there as the signed-in user. The Worker is
also the OAuth authorization server that ChatGPT signs its users in at; it signs them in at their org in turn. How it
works, the setup and trying it in ChatGPT: `docs/design/mcp.md`.

Deploy a channel with `wrangler deploy --env <channel>` in this folder. For `wrangler dev`, put the secrets in
`.dev.vars`, which git ignores.

## Tests

`bazel test //packages/dbdc-studio-mcp:all`: the type check against the WebWorker lib, ESLint, and the Worker in Node:
the metadata, the sign-in of a client with CIMD and with DCR against a fake org, the tokens, and `run_query` with the
Data Cloud token in the `_meta` of the view only.
