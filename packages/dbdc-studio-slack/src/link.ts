// Query links and their Work Objects, see docs/design/slack.md.
//
//   https://dev.dbdc.studio/embed?org=<origin>&key=<consumer key>&db=<database>&sql=<base64url>[&login=…][&title=…]
//
// A link names a query and where it runs, never who runs it: every viewer runs it as themselves. The Worker reads a
// link, checks every parameter and writes it again in one order, the normalized link. The fragment of a posted link is
// dropped, the Worker writes its own into the preview URL.

import { base64UrlDecode, base64UrlEncode, sha256Hex } from './crypto.js';

export interface QueryLink {
    /// The origin of the org, where the login starts, e.g. https://acme.my.salesforce.com
    org: string;
    /// The consumer key of the connected app of the org
    consumerKey: string;
    /// The Hyper Cloud database of Database.com
    database: string;
    /// The SQL text
    sql: string;
    /// The login hint of the login
    login?: string;
    /// The title of the card, else the first line of the SQL
    title?: string;
    /// The normalized link, the entity url
    url: string;
}

export const DEFAULT_DATABASE = 'default';
export const MAX_SQL_BYTES = 16 * 1024;
export const MAX_TITLE_LENGTH = 120;
export const MAX_SQL_FIELD_LENGTH = 500;
const CONSUMER_KEY = /^[A-Za-z0-9._-]{1,256}$/;
const DATABASE = /^[A-Za-z0-9_-]{1,128}$/;
const LOGIN = /^[^\s<>"']{1,128}$/;

export const ENTITY_TYPE = 'slack#/entities/item';
export const EXTERNAL_REF_TYPE = 'dbdc_query';
export const EMBED_MIME_TYPE = 'application/vnd.slack-embed';
export const PRODUCT_NAME = 'Database.com Studio';

/// Is a host one of the allowed hosts: equal to one of the suffixes or below it
export function isAllowedHost(host: string, suffixes: string[]): boolean {
    const lower = host.toLowerCase();
    return suffixes.some(suffix => {
        const s = suffix.trim().toLowerCase().replace(/^\./, '');
        return s.length > 0 && (lower === s || lower.endsWith(`.${s}`));
    });
}

export function parseHostSuffixes(list: string): string[] {
    return list
        .split(',')
        .map(s => s.trim())
        .filter(s => s.length > 0);
}

/// An https origin on an allowed host, null otherwise
export function readOrigin(value: string | null, hostSuffixes: string[]): string | null {
    if (value === null) return null;
    let url: URL;
    try {
        url = new URL(value.includes('://') ? value : `https://${value}`);
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') return null;
    if (!isAllowedHost(url.hostname, hostSuffixes)) return null;
    return url.origin;
}

export function encodeSql(sql: string): string {
    return base64UrlEncode(new TextEncoder().encode(sql));
}

function decodeSql(value: string): string | null {
    try {
        const bytes = base64UrlDecode(value);
        if (bytes.length === 0 || bytes.length > MAX_SQL_BYTES) return null;
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/// Write a link in the one order of its parameters
export function buildLinkUrl(appOrigin: string, link: Omit<QueryLink, 'url'>): string {
    const params = new URLSearchParams();
    params.set('org', link.org);
    params.set('key', link.consumerKey);
    params.set('db', link.database);
    params.set('sql', encodeSql(link.sql));
    if (link.login !== undefined) params.set('login', link.login);
    if (link.title !== undefined) params.set('title', link.title);
    return `${appOrigin}/embed?${params.toString()}`;
}

/// Read a query link of the app at `appOrigin`, null for any other link or an invalid parameter
export function parseQueryLink(text: string, appOrigin: string, hostSuffixes: string[]): QueryLink | null {
    let url: URL;
    try {
        url = new URL(text);
    } catch {
        return null;
    }
    if (url.origin !== appOrigin || url.username !== '' || url.password !== '') return null;
    if (url.pathname !== '/embed' && url.pathname !== '/embed.html') return null;
    const p = url.searchParams;
    const org = readOrigin(p.get('org'), hostSuffixes);
    const consumerKey = p.get('key');
    const database = p.get('db') ?? DEFAULT_DATABASE;
    const sqlParam = p.get('sql');
    if (org === null || consumerKey === null || !CONSUMER_KEY.test(consumerKey) || !DATABASE.test(database) || sqlParam === null) {
        return null;
    }
    const sql = decodeSql(sqlParam);
    if (sql === null || sql.trim().length === 0) return null;
    const login = p.get('login') ?? undefined;
    if (login !== undefined && !LOGIN.test(login)) return null;
    let title = p.get('title') ?? undefined;
    if (title !== undefined) {
        title = title.trim();
        if (title.length === 0) title = undefined;
        else title = truncate(title, MAX_TITLE_LENGTH);
    }
    const link = { org, consumerKey, database, sql, login, title };
    return { ...link, url: buildLinkUrl(appOrigin, link) };
}

export function truncate(text: string, length: number): string {
    return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}

/// The title of a card: the title of the link, else the first line of its SQL that isn't empty
export function linkTitle(link: QueryLink): string {
    if (link.title !== undefined) return link.title;
    const line = link.sql
        .split('\n')
        .map(l => l.trim())
        .find(l => l.length > 0 && !l.startsWith('--'));
    return truncate(line ?? 'Query', MAX_TITLE_LENGTH);
}

/// The external_ref id of a link: the first 128 bits of the SHA-256 of the normalized link
export async function entityId(link: QueryLink): Promise<string> {
    return (await sha256Hex(link.url)).slice(0, 32);
}

/// The entity of a link. The unfurl only says that there is a preview, the side panel of a viewer gets its URL. A plain
/// entity leaves out the custom fields, the shape of the entities of DashQL that Slack is known to take.
export async function buildEntity(link: QueryLink, previewUrl?: string, plain = false): Promise<Record<string, unknown>> {
    const fullSizePreview: Record<string, unknown> = { is_supported: true, mime_type: EMBED_MIME_TYPE };
    if (previewUrl !== undefined) fullSizePreview.preview_url = previewUrl;
    const entityPayload: Record<string, unknown> = {
        attributes: {
            title: { text: linkTitle(link) },
            display_type: 'Query',
            product_name: PRODUCT_NAME,
            full_size_preview: fullSizePreview,
        },
        // No `fields`: slack#/entities/item refuses it ("invalid additional property: fields"), even an empty one
    };
    if (!plain) {
        entityPayload.custom_fields = [
            { key: 'org', label: 'Org', value: new URL(link.org).hostname, type: 'string' },
            { key: 'database', label: 'Database', value: link.database, type: 'string' },
            { key: 'sql', label: 'SQL', value: truncate(link.sql, MAX_SQL_FIELD_LENGTH), type: 'string' },
        ];
    }
    return {
        entity_type: ENTITY_TYPE,
        url: link.url,
        external_ref: { id: await entityId(link), type: EXTERNAL_REF_TYPE },
        entity_payload: entityPayload,
    };
}
