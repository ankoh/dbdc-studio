// The Slack app of DBDC Studio as a Cloudflare Worker: query links become Work Objects whose side panel runs the query
// as the viewer, see docs/design/slack.md.
//
// One Worker per channel on its own path of slack.dbdc.studio, e.g. /dev/*:
//   POST /dev/events     Slack's events: link_shared → chat.unfurl, entity_details_requested → entity.presentDetails
//   POST /dev/commands   the slash command, `/dbdc-dev <sql>` and `/dbdc-dev connect <org> <consumer key> [database]`
//   GET  /dev/connect    the login of a viewer, from the user_auth_url of the side panel: redirects to the org
//   GET  /dev/oauth      the redirect of the org: exchanges the code, keeps the refresh token
//   GET  /dev/health
//
// Slack ignores the body of the answer to an event, the Worker answers at once and calls Slack in waitUntil.

import { hmacSha256Hex, deriveKeys, pkcePair, randomToken, signValue, timingSafeEqual, verifyValue, type Keys } from '../../dbdc-studio-worker-common/src/crypto.js';
import { buildEntity, buildLinkUrl, DEFAULT_DATABASE, parseQueryLink, type QueryLink } from './link.js';
import { parseHostSuffixes, readOrigin } from '../../dbdc-studio-worker-common/src/origin.js';
import { renderPage } from '../../dbdc-studio-worker-common/src/pages.js';
import {
    authorizationUrl,
    describeCoreToken,
    exchangeCode,
    exchangeDataCloudToken,
    refreshCoreToken,
    SalesforceError,
    type CoreTokens,
    type DataCloudToken,
} from '../../dbdc-studio-worker-common/src/salesforce.js';
import { TokenStore, type KeyValueStore, type Viewer } from './store.js';

export interface Env {
    /// dev, stable or latest, the first segment of the paths of this Worker
    CHANNEL: string;
    /// The origin of the app whose query links this Worker unfurls, e.g. https://dev.dbdc.studio
    APP_ORIGIN: string;
    /// The origin of the Worker, e.g. https://slack.dbdc.studio
    WORKER_ORIGIN: string;
    /// The hosts of the orgs and of their Data Cloud tenants, comma-separated suffixes, e.g. salesforce.com
    ORG_HOST_SUFFIXES: string;
    /// The name of the slash command, e.g. /dbdc-dev
    COMMAND: string;
    /// The scopes of a login, space-separated, e.g. `api cdp_query_api refresh_token`. The exchange for a Data Cloud token
    /// needs cdp_query_api (cdp_api alone gets invalid_scope), the connected app must grant every one of them.
    LOGIN_SCOPES?: string;
    /// Basic Information → App Credentials → Signing Secret
    SLACK_SIGNING_SECRET: string;
    /// OAuth & Permissions → Bot User OAuth Token
    SLACK_BOT_TOKEN: string;
    /// At least 32 random characters, the keys of the stored tokens and of the signed connect links
    TOKEN_SECRET: string;
    /// The tokens of the viewers, see store.ts
    TOKENS: KeyValueStore;
}

export interface Context {
    waitUntil(promise: Promise<unknown>): void;
}

export interface Dependencies {
    fetch: typeof fetch;
    /// Seconds since the epoch
    now: () => number;
}

const SLACK_API = 'https://slack.com/api';
/// The HKDF salt of the keys of this Worker, the stored tokens can't be read with another one
const KEY_SALT = 'dbdc-studio-slack';
/// Slack's limit for the age of a signed request
const MAX_REQUEST_AGE_SECONDS = 5 * 60;
/// The body of an event or a command is small, anything larger is not from Slack
const MAX_BODY_BYTES = 64 * 1024;
/// How long the connect link of a side panel stays valid
export const CONNECT_LINK_TTL_SECONDS = 30 * 60;

const defaultDependencies: Dependencies = {
    fetch: (input, init) => fetch(input, init),
    now: () => Math.floor(Date.now() / 1000),
};

export default {
    fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
        return handleRequest(request, env, ctx, defaultDependencies);
    },
};

interface Runtime {
    env: Env;
    deps: Dependencies;
    keys: Keys;
    store: TokenStore;
    hostSuffixes: string[];
}

export async function handleRequest(request: Request, env: Env, ctx: Context, deps: Dependencies): Promise<Response> {
    const path = new URL(request.url).pathname;
    const base = `/${env.CHANNEL}`;
    if (path === `${base}/health` && request.method === 'GET') {
        return new Response('ok\n', { headers: { 'content-type': 'text/plain' } });
    }
    const routes = [`${base}/events`, `${base}/commands`, `${base}/connect`, `${base}/oauth`];
    if (!routes.includes(path)) {
        return new Response('not found\n', { status: 404 });
    }
    let rt: Runtime;
    try {
        const keys = await deriveKeys(env.TOKEN_SECRET ?? '', KEY_SALT);
        rt = { env, deps, keys, store: new TokenStore(env.TOKENS, keys), hostSuffixes: parseHostSuffixes(env.ORG_HOST_SUFFIXES ?? '') };
    } catch (e) {
        console.error(`misconfigured: ${message(e)}`);
        return new Response('misconfigured\n', { status: 500 });
    }
    switch (path) {
        case `${base}/connect`:
            return request.method === 'GET' ? startLogin(request, rt) : methodNotAllowed('GET');
        case `${base}/oauth`:
            return request.method === 'GET' ? finishLogin(request, rt) : methodNotAllowed('GET');
    }
    if (request.method !== 'POST') {
        return methodNotAllowed('POST');
    }
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) {
        return new Response('too large\n', { status: 413 });
    }
    const verified = await verifySlackSignature(
        env.SLACK_SIGNING_SECRET,
        request.headers.get('x-slack-request-timestamp'),
        request.headers.get('x-slack-signature'),
        body,
        deps.now(),
    );
    if (!verified) {
        return new Response('invalid signature\n', { status: 401 });
    }
    if (path === `${base}/commands`) {
        return handleCommand(new URLSearchParams(body), rt);
    }
    let payload: SlackPayload;
    try {
        payload = JSON.parse(body) as SlackPayload;
    } catch {
        return new Response('invalid json\n', { status: 400 });
    }
    if (payload.type === 'url_verification') {
        return new Response(String(payload.challenge ?? ''), { headers: { 'content-type': 'text/plain' } });
    }
    // Slack retries an event that it thinks failed. Every event was answered at once, so a retry means that the call
    // to Slack may have been made already, and the trigger_id of a retried click has expired.
    if (request.headers.has('x-slack-retry-num')) {
        return new Response(null, { status: 200 });
    }
    if (payload.type === 'event_callback' && payload.event !== undefined) {
        const event = payload.event;
        const work = handleEvent(event, payload.team_id, rt).catch(e => {
            console.error(`event ${event.type} failed: ${message(e)}`);
        });
        ctx.waitUntil(work);
    }
    return new Response(null, { status: 200 });
}

function methodNotAllowed(allow: string): Response {
    return new Response('method not allowed\n', { status: 405, headers: { allow } });
}

function message(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

interface SlackPayload {
    type?: string;
    challenge?: unknown;
    team_id?: string;
    event?: SlackEvent;
}

interface SlackEvent {
    type?: string;
    user?: string;
    // link_shared
    channel?: string;
    message_ts?: string;
    unfurl_id?: string;
    source?: string;
    links?: { url?: string; domain?: string }[];
    // entity_details_requested
    trigger_id?: string;
    entity_url?: string;
    app_unfurl_url?: string;
    link?: { url?: string; domain?: string };
}

async function handleEvent(event: SlackEvent, team: string | undefined, rt: Runtime): Promise<void> {
    switch (event.type) {
        case 'link_shared':
            await unfurlLinks(event, rt);
            break;
        case 'entity_details_requested':
            await presentDetails(event, team, rt);
            break;
        default:
            break;
    }
}

function readLink(text: unknown, rt: Runtime): QueryLink | null {
    return typeof text === 'string' ? parseQueryLink(text, rt.env.APP_ORIGIN, rt.hostSuffixes) : null;
}

// link_shared → chat.unfurl with one entity per query link, without the preview URL
async function unfurlLinks(event: SlackEvent, rt: Runtime): Promise<void> {
    // app_unfurl_url is the link as it was posted, the entity has the normalized one
    const links = new Map<string, { posted: string; link: QueryLink }>();
    for (const shared of event.links ?? []) {
        const link = readLink(shared.url, rt);
        if (link !== null && !links.has(link.url)) {
            links.set(link.url, { posted: shared.url as string, link });
        }
    }
    if (links.size === 0) {
        return;
    }
    const entities = (plain: boolean) =>
        Promise.all(Array.from(links.values(), async ({ posted, link }) => ({ app_unfurl_url: posted, ...(await buildEntity(link, undefined, plain)) })));
    const params: Record<string, string> = { unfurls: '{}' };
    // unfurl_id and source identify links in the composer too, channel and ts only links of sent messages
    if (event.unfurl_id !== undefined && event.source !== undefined) {
        params.unfurl_id = event.unfurl_id;
        params.source = event.source;
    } else if (event.channel !== undefined && event.message_ts !== undefined) {
        params.channel = event.channel;
        params.ts = event.message_ts;
    } else {
        return;
    }
    await callWithEntity('chat.unfurl', params, async plain => JSON.stringify({ entities: await entities(plain) }), rt);
}

/// Call Slack with the metadata of an entity. Slack refuses a whole entity for one field that it doesn't take
/// (error_processing_metadata), and says little about which: the error is logged with what Slack said, and the call
/// is made again with the plain entity, so the card still shows.
async function callWithEntity(
    method: string,
    params: Record<string, string>,
    metadata: (plain: boolean) => Promise<string>,
    rt: Runtime,
): Promise<void> {
    try {
        await callSlack(method, { ...params, metadata: await metadata(false) }, rt);
    } catch (e) {
        if (!(e instanceof SlackError) || !METADATA_ERRORS.has(e.code)) throw e;
        console.error(`${e.message}, again with the plain entity`);
        await callSlack(method, { ...params, metadata: await metadata(true) }, rt);
    }
}

const METADATA_ERRORS = new Set(['error_processing_metadata', 'invalid_metadata']);

export class SlackError extends Error {
    constructor(
        readonly method: string,
        readonly code: string,
        detail: string,
    ) {
        super(`${method}: ${code}${detail}`);
    }
}

/// The signed claim of a connect link: who connects to which org
interface ConnectClaim {
    t: string;
    u: string;
    o: string;
    k: string;
    d: string;
    l?: string;
    /// The scopes of a diagnosis: the login reports what the org and Data Cloud answer instead of connecting
    s?: string;
    /// Expiry, seconds since the epoch
    e: number;
}

export async function connectUrl(
    rt: Runtime,
    viewer: Viewer,
    org: { org: string; consumerKey: string; database: string; login?: string },
    diagnoseScope?: string,
): Promise<string> {
    const claim: ConnectClaim = {
        t: viewer.team,
        u: viewer.user,
        o: org.org,
        k: org.consumerKey,
        d: org.database,
        l: org.login,
        s: diagnoseScope,
        e: rt.deps.now() + CONNECT_LINK_TTL_SECONDS,
    };
    const url = new URL(`/${rt.env.CHANNEL}/connect`, rt.env.WORKER_ORIGIN);
    url.searchParams.set('s', await signValue(rt.keys, 'connect', claim));
    return url.toString();
}

/// A fresh Data Cloud JWT of a viewer at the org of a link: the cached one, else a refresh of the core token and its
/// exchange. Null if the viewer has no connection or it was revoked.
async function viewerToken(rt: Runtime, viewer: Viewer, link: QueryLink): Promise<DataCloudToken | null> {
    const now = rt.deps.now();
    const cached = await rt.store.getDataCloudToken(viewer, link, now);
    if (cached !== null) return cached;
    const connection = await rt.store.getConnection(viewer, link);
    if (connection === null) return null;
    let core;
    try {
        core = await refreshCoreToken(rt.deps.fetch, { ...link, refreshToken: connection.refreshToken }, rt.hostSuffixes);
    } catch (e) {
        if (e instanceof SalesforceError && e.needsLogin) {
            await rt.store.deleteConnection(viewer, link);
            return null;
        }
        throw e;
    }
    // A connected app that rotates refresh tokens returns a new one
    if (core.refreshToken !== undefined && core.refreshToken !== connection.refreshToken) {
        await rt.store.putConnection(viewer, { ...connection, refreshToken: core.refreshToken });
    }
    const token = await exchangeDataCloudToken(rt.deps.fetch, core, rt.hostSuffixes, now);
    await rt.store.putDataCloudToken(viewer, link, token, now);
    return token;
}

/// The preview URL of a viewer: the link with the Data Cloud JWT in the fragment, which no server sees
export function previewUrl(link: QueryLink, fragment: Record<string, string>): string {
    return `${link.url}#${new URLSearchParams(fragment).toString()}`;
}

// entity_details_requested → entity.presentDetails. A viewer without a connection gets the connect prompt of Slack,
// one with a connection the preview URL with a fresh Data Cloud JWT.
async function presentDetails(event: SlackEvent, team: string | undefined, rt: Runtime): Promise<void> {
    if (event.trigger_id === undefined) {
        return;
    }
    let link: QueryLink | null = null;
    for (const candidate of [event.app_unfurl_url, event.link?.url, event.entity_url]) {
        link = readLink(candidate, rt);
        if (link !== null) break;
    }
    if (link === null) {
        return;
    }
    const params: Record<string, string> = { trigger_id: event.trigger_id };
    const present = (preview?: string) =>
        callWithEntity('entity.presentDetails', params, async plain => JSON.stringify(await buildEntity(link, preview, plain)), rt);
    if (team === undefined || event.user === undefined) {
        await present(previewUrl(link, { error: 'Slack did not say who opened the card' }));
        return;
    }
    const viewer = { team, user: event.user };
    let preview: string | null;
    try {
        const token = await viewerToken(rt, viewer, link);
        preview = token === null ? null : previewUrl(link, { hyper: token.hyperUrl, token: token.token });
    } catch (e) {
        console.error(`token of ${viewer.team}/${viewer.user} failed: ${message(e)}`);
        preview = previewUrl(link, { error: message(e) });
    }
    if (preview === null) {
        params.user_auth_required = 'true';
        params.user_auth_url = await connectUrl(rt, viewer, link);
        await present();
    } else {
        await present(preview);
    }
}

// The slash command. Its answer is the message: in the channel for a query link, else only for the user.
async function handleCommand(form: URLSearchParams, rt: Runtime): Promise<Response> {
    const team = form.get('team_id');
    const user = form.get('user_id');
    const text = (form.get('text') ?? '').trim();
    const command = rt.env.COMMAND;
    const reply = (body: Record<string, unknown>) => Response.json(body);
    const ephemeral = (text: string) => reply({ response_type: 'ephemeral', text });
    if (team === null || user === null) {
        return ephemeral('Slack did not say who sent the command.');
    }
    const viewer = { team, user };
    const usage =
        `\`${command} <sql>\` posts a query link that runs as whoever opens it.\n` +
        `\`${command} connect <org url> <consumer key> [database]\` connects you to an org and makes it the org of your links.\n` +
        `\`${command} scopes <scope> [<scope> …]\` logs in to your org with only these scopes and reports what Salesforce and Data Cloud answer.`;
    if (text === '' || text === 'help') {
        return ephemeral(usage);
    }
    const connect = /^connect(?:\s+(\S+))?(?:\s+(\S+))?(?:\s+(\S+))?\s*$/i.exec(text);
    if (connect !== null) {
        const org = readOrigin(connect[1] ?? null, rt.hostSuffixes);
        const consumerKey = connect[2];
        const database = connect[3] ?? DEFAULT_DATABASE;
        if (org === null || consumerKey === undefined) {
            return ephemeral(`The org must be an https URL on ${rt.hostSuffixes.join(', ')}, followed by the consumer key.\n${usage}`);
        }
        const probe = buildLinkUrl(rt.env.APP_ORIGIN, { org, consumerKey, database, sql: 'select 1' });
        if (parseQueryLink(probe, rt.env.APP_ORIGIN, rt.hostSuffixes) === null) {
            return ephemeral(`The consumer key or the database name is not valid.\n${usage}`);
        }
        await rt.store.putDefault(viewer, { org, consumerKey, database });
        return ephemeral(`Your links now run on ${new URL(org).hostname}. Connect your login: ${await connectUrl(rt, viewer, { org, consumerKey, database })}`);
    }
    const defaults = await rt.store.getDefault(viewer);
    if (defaults === null) {
        return ephemeral(`Pick an org first.\n${usage}`);
    }
    const scopes = /^scopes\s+(.+)$/i.exec(text);
    if (scopes !== null) {
        const scope = scopes[1].split(/[\s,]+/).filter(s => s.length > 0);
        if (!scope.every(s => /^[A-Za-z0-9_:.-]{1,64}$/.test(s))) {
            return ephemeral('A scope is a name like api, cdp_api or refresh_token.');
        }
        const link = await connectUrl(rt, viewer, defaults, scope.join(' '));
        return ephemeral(`Log in with the scopes ${scope.join(' ')} on ${new URL(defaults.org).hostname}, nothing is stored: ${link}`);
    }
    const sql = typedSql(text);
    if (sql === '') {
        return ephemeral(usage);
    }
    const url = buildLinkUrl(rt.env.APP_ORIGIN, { ...defaults, sql });
    if (parseQueryLink(url, rt.env.APP_ORIGIN, rt.hostSuffixes) === null) {
        return ephemeral('The query is too long for a link.');
    }
    return reply({ response_type: 'in_channel', text: url, unfurl_links: true });
}

/// The SQL of a slash command as it was typed. Slack escapes &, < and > in the text of a command (also without
/// should_escape), and the composer replaces quotes and dashes as the OS likes (Smart Quotes of macOS, Smart
/// Punctuation of iOS): ' becomes ‘ ’, " becomes “ ”, -- becomes —. Neither is SQL, so both are undone, also inside
/// string literals, where a typographic quote would rarely be meant. A query wrapped in ` or ``` is unwrapped.
export function typedSql(text: string): string {
    let sql = text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
        .replace(/\u2014/g, '--')
        .replace(/\u00A0/g, ' ')
        .trim();
    const fenced = /^```(?:sql\b)?([\s\S]*?)```$/i.exec(sql) ?? /^`([^`]*)`$/.exec(sql);
    if (fenced !== null) {
        sql = fenced[1].trim();
    }
    return sql;
}

// GET /connect?s=<signed claim>: start the login of a viewer at the org with PKCE
async function startLogin(request: Request, rt: Runtime): Promise<Response> {
    const signed = new URL(request.url).searchParams.get('s');
    const claim = signed === null ? null : await verifyValue<ConnectClaim>(rt.keys, 'connect', signed);
    if (claim === null || claim.e < rt.deps.now()) {
        return renderPage(400, 'This link has expired', 'Open the card in Slack again to get a new one.');
    }
    const org = readOrigin(claim.o, rt.hostSuffixes);
    if (org === null) {
        return renderPage(400, 'This org is not allowed', claim.o);
    }
    const { verifier, challenge } = await pkcePair();
    const nonce = randomToken();
    await rt.store.putLogin(nonce, {
        team: claim.t,
        user: claim.u,
        org,
        consumerKey: claim.k,
        database: claim.d,
        login: claim.l,
        verifier,
        diagnoseScope: claim.s,
    });
    const location = authorizationUrl({
        org,
        consumerKey: claim.k,
        redirectUri: redirectUri(rt.env),
        challenge,
        state: nonce,
        login: claim.l,
        scope: claim.s ?? (rt.env.LOGIN_SCOPES?.trim() || undefined),
    });
    return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

export function redirectUri(env: Env): string {
    return new URL(`/${env.CHANNEL}/oauth`, env.WORKER_ORIGIN).toString();
}

// GET /oauth?code=…&state=…: the redirect of the org. Exchanges the code, checks that Data Cloud hands out a token, and
// keeps the refresh token for the viewer.
async function finishLogin(request: Request, rt: Runtime): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const state = params.get('state');
    const pending = state === null ? null : await rt.store.takeLogin(state);
    if (pending === null) {
        return renderPage(400, 'This login has expired', 'Open the card in Slack again and connect once more.');
    }
    const error = params.get('error');
    if (error !== null) {
        return renderPage(400, 'The org refused the login', `${error}: ${params.get('error_description') ?? ''}`);
    }
    const code = params.get('code');
    if (code === null) {
        return renderPage(400, 'The org sent no code', '');
    }
    const viewer = { team: pending.team, user: pending.user };
    let core: CoreTokens;
    try {
        core = await exchangeCode(
            rt.deps.fetch,
            { org: pending.org, consumerKey: pending.consumerKey, redirectUri: redirectUri(rt.env), code, verifier: pending.verifier },
            rt.hostSuffixes,
        );
    } catch (e) {
        return renderPage(502, 'The login failed', message(e));
    }
    if (pending.diagnoseScope !== undefined) {
        return diagnose(rt, pending, core);
    }
    try {
        // The exchange first: whether Data Cloud takes the token says more than whether there is a refresh token
        const now = rt.deps.now();
        const token = await exchangeDataCloudToken(rt.deps.fetch, core, rt.hostSuffixes, now);
        if (core.refreshToken === undefined) {
            return renderPage(
                400,
                'The org gave no refresh token',
                'Data Cloud accepted the login, but without a refresh token the Worker cannot keep it. Add the scope "Perform requests at any time (refresh_token, offline_access)" to the connected app.',
                [['Salesforce token', describeCoreToken(core)]],
            );
        }
        await rt.store.putConnection(viewer, {
            org: pending.org,
            consumerKey: pending.consumerKey,
            refreshToken: core.refreshToken,
            id: core.id,
            connectedAt: now,
        });
        await rt.store.putDataCloudToken(viewer, pending, token, now);
        await rt.store.putDefault(viewer, { org: pending.org, consumerKey: pending.consumerKey, database: pending.database, login: pending.login });
    } catch (e) {
        return renderPage(502, 'The login failed', message(e));
    }
    return renderPage(200, 'Connected', `${new URL(pending.org).hostname} is connected. Close this tab and open the card in Slack again.`);
}

/// The report of a diagnosis: the scopes and format of the core token, the exchange, and the same for one refresh.
/// Shows no token and keeps nothing.
async function diagnose(rt: Runtime, pending: { org: string; consumerKey: string; diagnoseScope?: string }, core: CoreTokens): Promise<Response> {
    const rows: [string, string][] = [
        ['Org', new URL(pending.org).hostname],
        ['Requested scopes', pending.diagnoseScope ?? ''],
        ['Granted', describeCoreToken(core)],
        ['Refresh token', core.refreshToken === undefined ? 'no' : 'yes'],
    ];
    const exchange = async (token: CoreTokens): Promise<string> => {
        try {
            const dc = await exchangeDataCloudToken(rt.deps.fetch, token, rt.hostSuffixes, rt.deps.now());
            return `ok: ${new URL(dc.hyperUrl).hostname}, expires in ${Math.round((dc.expiresAt - rt.deps.now()) / 60)} min`;
        } catch (e) {
            return message(e);
        }
    };
    rows.push(['Exchange', await exchange(core)]);
    if (core.refreshToken !== undefined) {
        try {
            const refreshed = await refreshCoreToken(rt.deps.fetch, { ...pending, refreshToken: core.refreshToken }, rt.hostSuffixes);
            rows.push(['Refreshed', describeCoreToken(refreshed)], ['Exchange of the refreshed token', await exchange(refreshed)]);
        } catch (e) {
            rows.push(['Refresh', message(e)]);
        }
    }
    return renderPage(200, 'Diagnosis', 'Nothing was stored. Revoke the grant in the org (Connected Apps OAuth Usage) if you like.', rows);
}

async function callSlack(method: string, params: Record<string, string>, rt: Runtime): Promise<void> {
    const response = await rt.deps.fetch(`${SLACK_API}/${method}`, {
        method: 'POST',
        headers: {
            authorization: `Bearer ${rt.env.SLACK_BOT_TOKEN}`,
            'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(params).toString(),
    });
    if (!response.ok) {
        throw new Error(`${method}: HTTP ${response.status}`);
    }
    const result = (await response.json()) as { ok?: boolean; error?: string; response_metadata?: unknown };
    if (result.ok !== true) {
        // Slack names the field it refuses in response_metadata, if anywhere
        const detail = result.response_metadata === undefined ? '' : ` ${JSON.stringify(result.response_metadata)}`;
        throw new SlackError(method, result.error ?? 'unknown_error', detail);
    }
}

// Slack signs `v0:<timestamp>:<body>` with HMAC-SHA256 and the signing secret of the app
export async function verifySlackSignature(
    secret: string,
    timestamp: string | null,
    signature: string | null,
    body: string,
    now: number,
): Promise<boolean> {
    if (!secret || timestamp === null || signature === null || !/^\d+$/.test(timestamp)) {
        return false;
    }
    if (Math.abs(now - Number(timestamp)) > MAX_REQUEST_AGE_SECONDS) {
        return false;
    }
    const expected = `v0=${await hmacSha256Hex(secret, `v0:${timestamp}:${body}`)}`;
    return timingSafeEqual(expected, signature);
}
