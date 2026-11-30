# dbdc-studio-slack

The Slack app of DBDC Studio: a Cloudflare Worker that turns query links (`/embed?org=…&key=…&sql=…`) into Work
Objects. Each viewer connects their own login once, the side panel runs the query as them. How it works, the setup and
what to look at when nothing shows: `docs/design/slack_app.md`.

Deploy a channel with `wrangler deploy --env <channel>` in this folder. For `wrangler dev`, put the secrets in
`.dev.vars`, which git ignores.

## Tests

`bazel test //packages/dbdc-studio-slack:all`: the type check against the WebWorker lib, ESLint, and the Worker in Node
with a fake Slack, a fake org and a KV in memory.
