// The pages of the logins: a title and a line of text, every value escaped

export function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

export function renderPage(status: number, title: string, detail: string, rows: [string, string][] = []): Response {
    const table =
        rows.length === 0
            ? ''
            : `<table>${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`;
    return htmlPage(status, title, `<p>${escapeHtml(detail)}</p>${table}`);
}

/// A page with a body of HTML whose values the caller escaped. `formAction` lists the sources that a form of the page
/// may be sent to, and that the answer to it may redirect to.
export function htmlPage(status: number, title: string, body: string, options: { formAction?: string[]; headers?: Record<string, string> } = {}): Response {
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Database.com Studio</title>
<style>
body { font: 15px/1.5 system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: #f6f7f9; color: #1d1f23; }
main { max-width: 32rem; padding: 2rem; background: #fff; border: 1px solid #dde1e6; border-radius: 8px; }
h1 { font-size: 1.15rem; margin: 0 0 .5rem; }
p { margin: 0 0 .5rem; color: #4a4f57; overflow-wrap: anywhere; }
table { margin-top: 1rem; border-collapse: collapse; font-size: 14px; }
th, td { text-align: left; vertical-align: top; padding: .3rem .6rem .3rem 0; border-top: 1px solid #dde1e6; overflow-wrap: anywhere; }
th { white-space: nowrap; color: #4a4f57; font-weight: 500; }
form { display: grid; gap: .75rem; margin-top: 1rem; }
label { display: grid; gap: .2rem; font-size: 14px; font-weight: 500; }
input { font: inherit; padding: .4rem .5rem; border: 1px solid #c4c9d0; border-radius: 6px; background: inherit; color: inherit; }
button { font: inherit; font-weight: 500; padding: .5rem 1rem; border: 0; border-radius: 6px; background: #0b5cab; color: #fff; cursor: pointer; justify-self: start; }
small { color: #4a4f57; font-weight: 400; }
@media (prefers-color-scheme: dark) { body { background: #16181c; color: #e8eaed; } main { background: #1f2227; border-color: #33373e; } p, small { color: #b4b9c1; } input { border-color: #4a4f57; } }
</style>
</head>
<body><main><h1>${escapeHtml(title)}</h1>${body}</main></body>
</html>
`;
    const formAction = options.formAction === undefined ? '' : `; form-action ${options.formAction.join(' ')}`;
    return new Response(html, {
        status,
        headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'${formAction}`,
            'referrer-policy': 'no-referrer',
            ...options.headers,
        },
    });
}
