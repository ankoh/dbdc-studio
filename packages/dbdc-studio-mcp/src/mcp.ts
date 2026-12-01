// The MCP endpoint: Streamable HTTP with JSON responses and no session. initialize, the lists and the view need no
// token; run_query does, and answers without one with the challenge that makes ChatGPT start the sign-in
// (`_meta["mcp/www_authenticate"]`).
//
// run_query doesn't run the query on the server. It hands the view the embed URL with a fresh Data Cloud JWT of the
// user in its fragment, and the embed runs the query in the browser (docs/design/mcp.md). The model gets the query
// link without the token, which also opens in Slack.

import { base64UrlEncode } from '../../dbdc-studio-worker-common/src/crypto.js';
import { exchangeDataCloudToken, refreshCoreToken, SalesforceError, type DataCloudToken } from '../../dbdc-studio-worker-common/src/salesforce.js';
import { message, type Runtime } from './env.js';
import { SCOPE, wwwAuthenticate } from './oauth.js';
import type { Grant } from './store.js';
import { renderView, VIEW_MIME_TYPE, VIEW_URI } from './view.js';

/// The revisions of MCP this server answers in, the first is the one it offers when a client asks for another
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const TOOL_NAME = 'run_query';
export const MAX_SQL_BYTES = 16 * 1024;
const MAX_TITLE_LENGTH = 120;
const DATABASE = /^[A-Za-z0-9_-]{1,128}$/;

/// Who calls: the grant of a valid token, or nobody
export type Caller = { grantId: string; grant: Grant } | null;

type Answer = { result: object } | { error: { code: number; message: string } };

export async function answer(method: string, params: Record<string, unknown>, caller: Caller, rt: Runtime): Promise<Answer> {
    switch (method) {
        case 'initialize': {
            const requested = params.protocolVersion;
            return {
                result: {
                    protocolVersion: PROTOCOL_VERSIONS.includes(requested as string) ? requested : PROTOCOL_VERSIONS[0],
                    capabilities: { tools: {}, resources: {} },
                    serverInfo: { name: 'dbdc-studio', title: 'Database.com Studio', version: '0.1.0' },
                    instructions:
                        'Runs SQL queries on Database.com (the Hyper of Data Cloud) as the signed-in user and shows the result table to the user. You do not see the rows.',
                },
            };
        }
        case 'ping':
            return { result: {} };
        case 'tools/list':
            return { result: { tools: [toolDescriptor()] } };
        case 'tools/call':
            if (params.name !== TOOL_NAME) {
                return { error: { code: -32602, message: `Unknown tool: ${String(params.name)}` } };
            }
            return { result: await runQuery((params.arguments ?? {}) as Record<string, unknown>, caller, rt) };
        case 'resources/list':
            return { result: { resources: [{ uri: VIEW_URI, name: 'query', title: 'Database.com query', mimeType: VIEW_MIME_TYPE, _meta: viewMeta(rt) }] } };
        case 'resources/templates/list':
            return { result: { resourceTemplates: [] } };
        case 'resources/read':
            if (params.uri !== VIEW_URI) {
                return { error: { code: -32002, message: `Resource not found: ${String(params.uri)}` } };
            }
            return { result: { contents: [{ uri: VIEW_URI, mimeType: VIEW_MIME_TYPE, text: renderView(rt.env.APP_ORIGIN), _meta: viewMeta(rt) }] } };
        default:
            return { error: { code: -32601, message: `Method not found: ${method}` } };
    }
}

/// The view may frame the embed of the app. ChatGPT lets a view frame only origins of the registrable domain of the
/// MCP server, dbdc.studio.
function viewMeta(rt: Runtime) {
    return { ui: { csp: { frameDomains: [rt.env.APP_ORIGIN] }, prefersBorder: true } };
}

const SECURITY_SCHEMES = [{ type: 'oauth2', scopes: [SCOPE] }];

export function toolDescriptor() {
    return {
        name: TOOL_NAME,
        title: 'Run a Database.com query',
        description:
            'Runs a SQL query on Database.com as the signed-in user and shows the result table, its column statistics or the error to the user. ' +
            'The SQL is the dialect of Hyper (PostgreSQL-like); the database of the sign-in is attached as `lakehouse`. ' +
            'The query runs in the view, you do not get its rows: describe what the query does instead of the result.',
        inputSchema: {
            type: 'object',
            properties: {
                sql: { type: 'string', description: 'The SQL text' },
                title: { type: 'string', description: 'A short title of the query, shown above it' },
                database: { type: 'string', description: 'The Hyper Cloud database, the one chosen at the sign-in if missing' },
            },
            required: ['sql'],
            additionalProperties: false,
        },
        securitySchemes: SECURITY_SCHEMES,
        _meta: {
            ui: { resourceUri: VIEW_URI },
            'openai/outputTemplate': VIEW_URI,
            securitySchemes: SECURITY_SCHEMES,
            'openai/toolInvocation/invoking': 'Preparing the query',
            'openai/toolInvocation/invoked': 'Query ready',
        },
    };
}

function errorResult(text: string, meta?: Record<string, unknown>) {
    return { content: [{ type: 'text', text }], isError: true, ...(meta === undefined ? {} : { _meta: meta }) };
}

/// The result that makes the host sign the user in
function signInResult(rt: Runtime, description: string) {
    return errorResult(description, { 'mcp/www_authenticate': [wwwAuthenticate(rt, { code: 'invalid_token', description })] });
}

async function runQuery(args: Record<string, unknown>, caller: Caller, rt: Runtime) {
    if (caller === null) return signInResult(rt, 'Sign in to Database.com to run queries.');
    const sql = typeof args.sql === 'string' ? args.sql : '';
    if (sql.trim() === '') return errorResult('The argument sql is missing.');
    if (new TextEncoder().encode(sql).length > MAX_SQL_BYTES) return errorResult(`The SQL text is larger than ${MAX_SQL_BYTES} bytes.`);
    const title = typeof args.title === 'string' && args.title.trim() !== '' ? args.title.trim().slice(0, MAX_TITLE_LENGTH) : undefined;
    const database = typeof args.database === 'string' && args.database !== '' ? args.database : caller.grant.database;
    if (!DATABASE.test(database)) return errorResult('The database name may have letters, digits, _ and -.');
    let token: DataCloudToken | null;
    try {
        token = await dataCloudToken(rt, caller.grantId, caller.grant);
    } catch (e) {
        console.error(`token of a grant failed: ${message(e)}`);
        return errorResult(`Database.com refused the token: ${message(e)}`);
    }
    if (token === null) return signInResult(rt, 'The sign-in at Database.com has expired, sign in again.');
    const link = queryLink(rt.env.APP_ORIGIN, { ...caller.grant, database, sql, title });
    const fragment = new URLSearchParams({ hyper: token.hyperUrl, token: token.token }).toString();
    const org = new URL(caller.grant.org).hostname;
    return {
        content: [
            {
                type: 'text',
                text: `The view runs the query on ${org}, database ${database}, as the signed-in user and shows the result to the user. Query link (opens in Slack too): ${link}`,
            },
        ],
        structuredContent: { org, database, sql, title: title ?? null, link },
        // For the view only: the host doesn't show _meta to the model
        _meta: { embedUrl: `${link}#${fragment}` },
    };
}

/// The query link of the app, the parameters in the order of the Slack app (link.ts of dbdc-studio-slack)
export function queryLink(appOrigin: string, q: { org: string; consumerKey: string; database: string; sql: string; title?: string }): string {
    const params = new URLSearchParams();
    params.set('org', q.org);
    params.set('key', q.consumerKey);
    params.set('db', q.database);
    params.set('sql', base64UrlEncode(new TextEncoder().encode(q.sql)));
    if (q.title !== undefined) params.set('title', q.title);
    return `${appOrigin}/embed?${params.toString()}`;
}

/// A fresh Data Cloud JWT of a grant: the cached one, else a refresh of the core token and its exchange. Null if the
/// org revoked the refresh token; the grant is gone then.
async function dataCloudToken(rt: Runtime, grantId: string, grant: Grant): Promise<DataCloudToken | null> {
    const now = rt.deps.now();
    const cached = await rt.store.getDataCloudToken(grantId, now);
    if (cached !== null) return cached;
    let core;
    try {
        core = await refreshCoreToken(rt.deps.fetch, grant, rt.hostSuffixes);
    } catch (e) {
        if (e instanceof SalesforceError && e.needsLogin) {
            await rt.store.deleteGrant(grantId);
            return null;
        }
        throw e;
    }
    // A connected app that rotates refresh tokens returns a new one
    if (core.refreshToken !== undefined && core.refreshToken !== grant.refreshToken) {
        await rt.store.putGrant(grantId, { ...grant, refreshToken: core.refreshToken });
    }
    const token = await exchangeDataCloudToken(rt.deps.fetch, core, rt.hostSuffixes, now);
    await rt.store.putDataCloudToken(grantId, token, now);
    return token;
}
