// The parameters of the embed of a query link, see docs/design/slack.md.
//
//   /embed?org=<origin>&key=<consumer key>&db=<database>&sql=<base64url>[&title=…]#hyper=<origin>&token=<jwt>
//
// The query string names the query, the fragment carries the Data Cloud JWT of the viewer that the Slack app put into
// the preview URL. The fragment never reaches a server and is removed from the URL at once.

export interface EmbedLink {
    org: string;
    database: string;
    sql: string;
    title: string;
}

export interface EmbedCredentials {
    /// The origin of the Hyper of the Data Cloud tenant
    hyperUrl: string;
    /// The Data Cloud JWT
    token: string;
    /// The tenant of the token, the `audience` of every request
    audience: string;
}

/// What the embed got: a link, and the credentials of the viewer or the error of the Slack app
export interface EmbedInput {
    link: EmbedLink | null;
    credentials: EmbedCredentials | null;
    error: string | null;
}

function decodeSql(value: string | null): string | null {
    if (value === null || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    try {
        const text = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
        return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, c => c.charCodeAt(0)));
    } catch {
        return null;
    }
}

function httpsOrigin(value: string | null): string | null {
    if (value === null) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.origin : null;
    } catch {
        return null;
    }
}

/// The audience of a Data Cloud JWT: its tenant, without checking the signature
export function readAudience(jwt: string): string {
    const part = jwt.split('.')[1] ?? '';
    try {
        const text = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
        const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, c => c.charCodeAt(0)))) as Record<string, unknown>;
        return typeof payload.audienceTenantId === 'string' ? payload.audienceTenantId : '';
    } catch {
        return '';
    }
}

/// The first line of a SQL text that isn't empty or a comment
export function firstLine(sql: string): string {
    return sql.split('\n').map(l => l.trim()).find(l => l.length > 0 && !l.startsWith('--')) ?? 'Query';
}

export function readLink(search: URLSearchParams): EmbedLink | null {
    const org = httpsOrigin(search.get('org'));
    const sql = decodeSql(search.get('sql'));
    if (org === null || sql === null || sql.trim() === '') return null;
    const database = search.get('db') ?? 'default';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(database)) return null;
    return { org, database, sql, title: (search.get('title') ?? '').trim() || firstLine(sql) };
}

/// Read the input of the page and remove the fragment from the URL, so that the token stays out of the history
export function takeEmbedInput(location: Location, history: History): EmbedInput {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (location.hash !== '') {
        try {
            history.replaceState(null, '', location.pathname + location.search);
        } catch {
            // A sandbox may refuse it, the frame keeps its URL
        }
    }
    const link = readLink(new URLSearchParams(location.search));
    const hyperUrl = httpsOrigin(fragment.get('hyper'));
    const token = fragment.get('token');
    const credentials = hyperUrl !== null && token !== null && token.length > 0 ? { hyperUrl, token, audience: readAudience(token) } : null;
    return { link, credentials, error: fragment.get('error') };
}
