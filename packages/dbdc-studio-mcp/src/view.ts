// The view of the tool run_query, an MCP App (text/html;profile=mcp-app). The host renders it in a sandboxed frame of
// its own origin, which isn't cross-origin isolated, so the view frames the embed of the app, which isolates itself
// with Document-Isolation-Policy and runs the query with the embedded Hyper (docs/design/mcp.md).
//
// The view gets the embed URL, which carries the Data Cloud JWT in its fragment, from the `_meta` of the tool result:
// the host hands `_meta` to the view and not to the model. It reads it from ui/notifications/tool-result of MCP Apps,
// and from window.openai.toolResponseMetadata of ChatGPT, whichever comes first.

export const VIEW_URI = 'ui://dbdc-studio/query.html';
export const VIEW_MIME_TYPE = 'text/html;profile=mcp-app';
/// The revision of MCP Apps that the view speaks
const APPS_PROTOCOL_VERSION = '2026-01-26';
/// The height of the frame of the embed, the view reports it to the host
export const EMBED_HEIGHT = 640;

export function renderView(appOrigin: string): string {
    // The origin may not close the script element early
    const config = JSON.stringify({ embedPrefix: `${appOrigin}/embed?`, protocolVersion: APPS_PROTOCOL_VERSION, height: EMBED_HEIGHT }).replaceAll(
        '<',
        '\\u003c',
    );
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
html, body { margin: 0; background: transparent; }
#status { font: 14px/1.5 system-ui, sans-serif; padding: 12px 16px; color: #4a4f57; white-space: pre-wrap; overflow-wrap: anywhere; }
#status:empty { display: none; }
iframe { display: block; width: 100%; border: 0; }
@media (prefers-color-scheme: dark) { #status { color: #b4b9c1; } }
</style>
</head>
<body>
<div id="status">Waiting for the query…</div>
<script type="module">
const config = ${config};
const status = document.getElementById('status');
const send = message => window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
const resize = () => send({ method: 'ui/notifications/size-changed', params: { height: document.documentElement.scrollHeight } });
let shown = null;

// A tool result: the embed of its URL, or the text of an error such as a sign-in that is needed
function show(result) {
    const url = result?._meta?.embedUrl;
    if (typeof url === 'string' && url.startsWith(config.embedPrefix)) {
        if (shown === url) return;
        shown = url;
        status.textContent = '';
        document.querySelector('iframe')?.remove();
        const frame = document.createElement('iframe');
        frame.style.height = config.height + 'px';
        frame.title = 'Database.com query';
        frame.src = url;
        document.body.append(frame);
    } else if (shown === null) {
        const text = (result?.content ?? []).filter(c => c?.type === 'text').map(c => c.text).join('\\n');
        status.textContent = text || 'The tool returned no query.';
    }
    resize();
}

window.addEventListener('message', event => {
    const message = event.data;
    if (event.source !== window.parent || message?.jsonrpc !== '2.0') return;
    if (message.id === 1 && message.method === undefined) {
        send({ method: 'ui/notifications/initialized', params: {} });
    } else if (message.method === 'ui/notifications/tool-result') {
        show(message.params);
    } else if (message.id !== undefined && message.method !== undefined) {
        // A request of the host, e.g. ping or ui/resource-teardown
        send({ id: message.id, result: {} });
    }
});

// ChatGPT also sets the result on window.openai, and announces changes with openai:set_globals
const fromOpenAI = () => {
    const meta = window.openai?.toolResponseMetadata;
    if (meta?.embedUrl) show({ _meta: meta, content: [] });
};
window.addEventListener('openai:set_globals', fromOpenAI);
fromOpenAI();

document.addEventListener('securitypolicyviolation', event => {
    status.textContent = 'The host blocked ' + event.effectiveDirective + ' ' + event.blockedURI;
    resize();
});

send({
    id: 1,
    method: 'ui/initialize',
    params: { appInfo: { name: 'Database.com Studio', version: '0.1.0' }, appCapabilities: {}, protocolVersion: config.protocolVersion },
});
</script>
</body>
</html>
`;
}
