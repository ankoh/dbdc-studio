// The query link of a script for Slack, see docs/design/slack.md. The order of the parameters is the order in which the
// Slack app writes a link again (buildLinkUrl of packages/dbdc-studio-slack/src/link.ts), so a copied link is already
// the normalized one.

export interface QueryLinkParams {
    /// The instance URL of the Database.com connection, any URL of the org
    instanceUrl: string;
    /// The consumer key of the connected app of the connection
    consumerKey: string;
    /// The Hyper Cloud database, `default` if empty
    database?: string;
    sql: string;
    /// The login of the connection, a login hint for the viewers
    login?: string;
    title?: string;
}

/// The Slack app takes at most this much SQL in a link
export const MAX_LINK_SQL_BYTES = 16 * 1024;
const LOGIN = /^[^\s<>"']{1,128}$/;

export class QueryLinkError extends Error {}

function base64Url(bytes: Uint8Array): string {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/// The query link of a script at the origin of the app whose Slack app unfurls it
export function buildQueryLink(linkOrigin: string, params: QueryLinkParams): string {
    let org: string;
    try {
        const url = new URL(params.instanceUrl.includes('://') ? params.instanceUrl : `https://${params.instanceUrl}`);
        if (url.protocol !== 'https:') throw new Error();
        org = url.origin;
    } catch {
        throw new QueryLinkError('The connection has no https instance URL');
    }
    if (!/^[A-Za-z0-9._-]{1,256}$/.test(params.consumerKey)) {
        throw new QueryLinkError('The connection has no consumer key');
    }
    const database = params.database?.trim() || 'default';
    const sql = params.sql.trim();
    if (sql.length === 0) throw new QueryLinkError('The script is empty');
    const bytes = new TextEncoder().encode(sql);
    if (bytes.length > MAX_LINK_SQL_BYTES) {
        throw new QueryLinkError(`The script is too long for a link (${Math.round(bytes.length / 1024)} KB, at most 16 KB)`);
    }
    const search = new URLSearchParams();
    search.set('org', org);
    search.set('key', params.consumerKey);
    search.set('db', database);
    search.set('sql', base64Url(bytes));
    const login = params.login?.trim();
    if (login && LOGIN.test(login)) search.set('login', login);
    const title = params.title?.trim();
    if (title) search.set('title', title.length <= 120 ? title : `${title.slice(0, 119)}…`);
    return `${new URL(linkOrigin).origin}/embed?${search.toString()}`;
}
