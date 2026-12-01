// The authorization server of the MCP endpoint, see docs/design/mcp.md. A client such as ChatGPT signs its user in
// here; the Worker signs the user in at their org in turn and keeps the Salesforce refresh token. The client gets
// tokens of the Worker, which name the grant and nothing of Salesforce.
//
//   GET  /<channel>/authorize   the request of the client: a page that asks for the org
//   POST /<channel>/authorize   the org of the user: redirects to the org's login with PKCE
//   GET  /<channel>/oauth       the redirect of the org: keeps the refresh token, redirects to the client with a code
//   POST /<channel>/token       the code or the refresh token of the client for an access token
//   POST /<channel>/register    Dynamic Client Registration (RFC 7591), without state: the client id is signed
//
// Clients are public and use PKCE (S256). A client id is either the URL of a Client ID Metadata Document, which the
// Worker fetches (ChatGPT: https://chatgpt.com/oauth/client.json), or one that /register signed. Every redirect to a
// client carries `iss` (RFC 9207).

import { base64UrlEncode, pkcePair, randomToken, signValue, verifyValue } from '../../dbdc-studio-worker-common/src/crypto.js';
import { isAllowedHost, readOrigin } from '../../dbdc-studio-worker-common/src/origin.js';
import { escapeHtml, htmlPage, renderPage } from '../../dbdc-studio-worker-common/src/pages.js';
import {
    authorizationUrl,
    describeCoreToken,
    exchangeCode,
    exchangeDataCloudToken,
    type CoreTokens,
} from '../../dbdc-studio-worker-common/src/salesforce.js';
import { message, urls, type Runtime } from './env.js';
import type { AuthorizeRequest, OrgChoice } from './store.js';

/// The one scope of the Worker: run queries as the user
export const SCOPE = 'query';
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
/// How long the page of an authorization request may be sent
const AUTHORIZE_PAGE_TTL_SECONDS = 30 * 60;
const DEFAULT_DATABASE = 'default';
const CONSUMER_KEY = /^[A-Za-z0-9._-]{1,256}$/;
const DATABASE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_METADATA_BYTES = 16 * 1024;
const MAX_REDIRECT_URIS = 10;
/// The cookie that binds the form of the authorize page to the browser that got it
const CSRF_COOKIE = '__Host-dbdc-mcp-csrf';
/// The cookie that remembers the org of the last sign-in, to fill in the form
const ORG_COOKIE = 'dbdc-mcp-org';

export const CORS_HEADERS = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id',
    'access-control-expose-headers': 'www-authenticate, mcp-session-id',
};

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...CORS_HEADERS, ...headers } });
}

function oauthError(error: string, description: string, status = 400): Response {
    return json({ error, error_description: description }, status);
}

// The metadata documents

export function protectedResourceMetadata(rt: Runtime): Response {
    const u = urls(rt.env);
    return json(
        {
            resource: u.resource,
            authorization_servers: [u.issuer],
            scopes_supported: [SCOPE],
            bearer_methods_supported: ['header'],
            resource_name: 'Database.com Studio',
        },
        200,
        { 'cache-control': 'public, max-age=300' },
    );
}

export function authorizationServerMetadata(rt: Runtime): Response {
    const u = urls(rt.env);
    return json(
        {
            issuer: u.issuer,
            authorization_endpoint: u.authorize,
            token_endpoint: u.token,
            registration_endpoint: u.register,
            response_types_supported: ['code'],
            response_modes_supported: ['query'],
            grant_types_supported: ['authorization_code', 'refresh_token'],
            code_challenge_methods_supported: ['S256'],
            token_endpoint_auth_methods_supported: ['none'],
            scopes_supported: [SCOPE],
            client_id_metadata_document_supported: true,
            authorization_response_iss_parameter_supported: true,
        },
        200,
        { 'cache-control': 'public, max-age=300' },
    );
}

// The clients

export interface Client {
    id: string;
    name: string;
    redirectUris: string[];
}

/// The claim of a client id that /register signed
interface RegisteredClaim {
    /// The redirect URIs
    r: string[];
    /// The name of the client
    n?: string;
}

const REGISTERED_PREFIX = 'dcr.';

/// A redirect URI that a client may register: https on an allowed host, or http on the loopback for local clients
function checkRedirectUri(value: unknown, rt: Runtime): string | null {
    if (typeof value !== 'string' || value.length > 512) return null;
    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }
    if (url.hash !== '' || url.username !== '' || url.password !== '') return null;
    const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
    if (rt.redirectHosts !== null && !loopback && !isAllowedHost(url.hostname, rt.redirectHosts)) return null;
    return value;
}

function checkRedirectUris(value: unknown, rt: Runtime): string[] | null {
    if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REDIRECT_URIS) return null;
    const uris = value.map(v => checkRedirectUri(v, rt));
    return uris.every(u => u !== null) ? (uris as string[]) : null;
}

function clientName(value: unknown, fallback: string): string {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim().slice(0, 100) : fallback;
}

/// The client of a client id: a metadata document at its URL, or a registration that the Worker signed
export async function resolveClient(rt: Runtime, clientId: string | null): Promise<Client | null> {
    if (clientId === null || clientId.length > 4096) return null;
    if (clientId.startsWith(REGISTERED_PREFIX)) {
        const claim = await verifyValue<RegisteredClaim>(rt.keys, 'client', clientId.slice(REGISTERED_PREFIX.length));
        if (claim === null) return null;
        const redirectUris = checkRedirectUris(claim.r, rt);
        return redirectUris === null ? null : { id: clientId, name: clientName(claim.n, new URL(redirectUris[0]).host), redirectUris };
    }
    return fetchClientMetadata(rt, clientId);
}

/// A Client ID Metadata Document: an https URL with a path, whose JSON names itself as client_id
async function fetchClientMetadata(rt: Runtime, clientId: string): Promise<Client | null> {
    let url: URL;
    try {
        url = new URL(clientId);
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.pathname === '/' || url.hash !== '' || url.username !== '' || url.password !== '') return null;
    try {
        // Workers take no redirect: 'error'. A redirect is not followed: the document must be at its own URL.
        const response = await rt.deps.fetch(url.toString(), { headers: { accept: 'application/json' }, redirect: 'manual' });
        if (!response.ok) {
            console.error(`client metadata of ${url.host}: HTTP ${response.status}`);
            return null;
        }
        const text = await response.text();
        if (text.length > MAX_METADATA_BYTES) return null;
        const doc = JSON.parse(text) as Record<string, unknown>;
        if (doc.client_id !== clientId) return null;
        const redirectUris = checkRedirectUris(doc.redirect_uris, rt);
        return redirectUris === null ? null : { id: clientId, name: clientName(doc.client_name, url.host), redirectUris };
    } catch (e) {
        console.error(`client metadata of ${url.host}: ${message(e)}`);
        return null;
    }
}

// POST /register
export async function register(request: Request, rt: Runtime): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return oauthError('invalid_client_metadata', 'The registration is too large.');
    let body: Record<string, unknown>;
    try {
        body = JSON.parse(text) as Record<string, unknown>;
    } catch {
        return oauthError('invalid_client_metadata', 'The registration is not JSON.');
    }
    const redirectUris = checkRedirectUris(body.redirect_uris, rt);
    if (redirectUris === null) {
        const hosts = rt.redirectHosts === null ? 'https' : `https on ${rt.redirectHosts.join(', ')}`;
        return oauthError('invalid_redirect_uri', `Every redirect URI must be ${hosts}, or http on the loopback.`);
    }
    const name = typeof body.client_name === 'string' ? clientName(body.client_name, '') : '';
    const claim: RegisteredClaim = name === '' ? { r: redirectUris } : { r: redirectUris, n: name };
    const clientId = REGISTERED_PREFIX + (await signValue(rt.keys, 'client', claim));
    return json(
        {
            client_id: clientId,
            client_id_issued_at: rt.deps.now(),
            ...(name === '' ? {} : { client_name: name }),
            redirect_uris: redirectUris,
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            // Public clients only: whatever the client asked for, it authenticates with PKCE
            token_endpoint_auth_method: 'none',
        },
        201,
    );
}

/// The redirect to the client with the parameters of the response, `iss` included
function redirectToClient(rt: Runtime, redirectUri: string, state: string | undefined, params: Record<string, string>): Response {
    const url = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (state !== undefined) url.searchParams.set('state', state);
    url.searchParams.set('iss', urls(rt.env).issuer);
    return new Response(null, { status: 302, headers: { location: url.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}

/// The signed claim of the authorize page: the checked request and the CSRF value of its cookie
interface AuthorizeClaim {
    q: AuthorizeRequest;
    x: string;
    e: number;
}

function readCookie(request: Request, name: string): string | null {
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
        const eq = part.indexOf('=');
        if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
    }
    return null;
}

function rememberedOrg(request: Request): Partial<OrgChoice> {
    const value = readCookie(request, ORG_COOKIE);
    if (value === null) return {};
    try {
        const parsed = JSON.parse(decodeURIComponent(value)) as Record<string, unknown>;
        const pick = (k: string) => (typeof parsed[k] === 'string' ? (parsed[k] as string) : undefined);
        return { org: pick('org'), consumerKey: pick('consumerKey'), database: pick('database') };
    } catch {
        return {};
    }
}

// GET /authorize
export async function startAuthorization(request: Request, rt: Runtime): Promise<Response> {
    const p = new URL(request.url).searchParams;
    const client = await resolveClient(rt, p.get('client_id'));
    if (client === null) {
        return renderPage(400, 'Unknown client', 'The app that sent you here is not registered, or its registration could not be read.');
    }
    // A client with one redirect URI may leave it out
    const redirectUri = p.get('redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null);
    if (redirectUri === null || !client.redirectUris.includes(redirectUri)) {
        return renderPage(400, 'Unknown redirect', 'The app asked to return to an address that it did not register.');
    }
    // From here on the errors go back to the client
    const state = p.get('state') ?? undefined;
    const fail = (error: string, description: string) => redirectToClient(rt, redirectUri, state, { error, error_description: description });
    if (p.get('response_type') !== 'code') return fail('unsupported_response_type', 'Only the code flow is supported.');
    const challenge = p.get('code_challenge');
    if (challenge === null || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge) || p.get('code_challenge_method') !== 'S256') {
        return fail('invalid_request', 'PKCE with S256 is required.');
    }
    const resource = p.get('resource') ?? undefined;
    if (resource !== undefined && resource !== urls(rt.env).resource) return fail('invalid_target', `Tokens are only issued for ${urls(rt.env).resource}.`);
    const q: AuthorizeRequest = { clientId: client.id, clientName: client.name, redirectUri, state, challenge, scope: SCOPE, resource };
    const csrf = randomToken(16);
    const signed = await signValue(rt.keys, 'authorize', { q, x: csrf, e: rt.deps.now() + AUTHORIZE_PAGE_TTL_SECONDS } satisfies AuthorizeClaim);
    return authorizePage(rt, 200, q, signed, rememberedOrg(request), null, {
        'set-cookie': `${CSRF_COOKIE}=${csrf}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${AUTHORIZE_PAGE_TTL_SECONDS}`,
    });
}

function authorizePage(
    rt: Runtime,
    status: number,
    q: AuthorizeRequest,
    signed: string,
    values: Partial<OrgChoice>,
    error: string | null,
    headers: Record<string, string> = {},
): Response {
    const field = (name: string, label: string, hint: string, value: string | undefined, placeholder: string) =>
        `<label>${escapeHtml(label)} <small>${escapeHtml(hint)}</small>` +
        `<input name="${name}" value="${escapeHtml(value ?? '')}" placeholder="${escapeHtml(placeholder)}" required autocomplete="off" spellcheck="false"></label>`;
    const body =
        `<p><b>${escapeHtml(q.clientName)}</b> wants to run Database.com queries as you. It will return to ` +
        `<b>${escapeHtml(new URL(q.redirectUri).host)}</b>.</p>` +
        (error === null ? '' : `<p role="alert"><b>${escapeHtml(error)}</b></p>`) +
        `<form method="post" action="${escapeHtml(urls(rt.env).authorize)}">` +
        `<input type="hidden" name="request" value="${escapeHtml(signed)}">` +
        field('org', 'Org', 'the URL of your My Domain', values.org, 'https://acme.my.salesforce.com') +
        field('consumer_key', 'Consumer key', 'of the connected app', values.consumerKey, '3MVG9…') +
        field('database', 'Database', 'the Hyper Cloud database', values.database ?? DEFAULT_DATABASE, DEFAULT_DATABASE) +
        `<button type="submit">Sign in at the org</button></form>`;
    // The answer to the form redirects to the org, which form-action covers as well
    return htmlPage(status, 'Sign in to Database.com', body, { formAction: ["'self'", 'https:'], headers });
}

// POST /authorize
export async function continueAuthorization(request: Request, rt: Runtime): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return renderPage(413, 'Too large', '');
    const form = new URLSearchParams(text);
    const claim = await verifyValue<AuthorizeClaim>(rt.keys, 'authorize', form.get('request') ?? '');
    if (claim === null || claim.e < rt.deps.now()) {
        return renderPage(400, 'This page has expired', 'Start the sign-in in your app again.');
    }
    if (readCookie(request, CSRF_COOKIE) !== claim.x) {
        return renderPage(403, 'Start the sign-in in your app', 'This form was not opened in this browser.');
    }
    const values = {
        org: (form.get('org') ?? '').trim(),
        consumerKey: (form.get('consumer_key') ?? '').trim(),
        database: (form.get('database') ?? '').trim() || DEFAULT_DATABASE,
    };
    const again = (error: string) => authorizePage(rt, 400, claim.q, form.get('request') ?? '', values, error);
    const org = readOrigin(values.org, rt.hostSuffixes);
    if (org === null) return again(`The org must be an https URL on ${rt.hostSuffixes.join(', ')}.`);
    if (!CONSUMER_KEY.test(values.consumerKey)) return again('The consumer key is not valid.');
    if (!DATABASE.test(values.database)) return again('The database name may have letters, digits, _ and -.');
    const choice: OrgChoice = { org, consumerKey: values.consumerKey, database: values.database };
    const { verifier, challenge } = await pkcePair();
    const nonce = randomToken();
    await rt.store.putLogin(nonce, { ...choice, request: claim.q, verifier });
    const location = authorizationUrl({
        org,
        consumerKey: choice.consumerKey,
        redirectUri: urls(rt.env).orgRedirect,
        challenge,
        state: nonce,
        scope: rt.env.LOGIN_SCOPES?.trim() || undefined,
    });
    const remember = encodeURIComponent(JSON.stringify(choice));
    return new Response(null, {
        status: 302,
        headers: {
            location,
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'set-cookie': `${ORG_COOKIE}=${remember}; Path=/${rt.env.CHANNEL}/; Secure; HttpOnly; SameSite=Lax; Max-Age=31536000`,
        },
    });
}

// GET /oauth: the redirect of the org. Keeps the refresh token as a grant and sends the client a code for it.
export async function finishOrgLogin(request: Request, rt: Runtime): Promise<Response> {
    const params = new URL(request.url).searchParams;
    const state = params.get('state');
    const pending = state === null ? null : await rt.store.takeLogin(state);
    if (pending === null) {
        return renderPage(400, 'This sign-in has expired', 'Start the sign-in in your app again.');
    }
    const q = pending.request;
    const error = params.get('error');
    if (error !== null) {
        return redirectToClient(rt, q.redirectUri, q.state, {
            error: 'access_denied',
            error_description: `The org refused the sign-in: ${error} ${params.get('error_description') ?? ''}`.trim(),
        });
    }
    const code = params.get('code');
    if (code === null) return renderPage(400, 'The org sent no code', '');
    let core: CoreTokens;
    try {
        core = await exchangeCode(
            rt.deps.fetch,
            { org: pending.org, consumerKey: pending.consumerKey, redirectUri: urls(rt.env).orgRedirect, code, verifier: pending.verifier },
            rt.hostSuffixes,
        );
    } catch (e) {
        return renderPage(502, 'The sign-in failed', message(e));
    }
    const now = rt.deps.now();
    const grantId = randomToken();
    try {
        // The exchange first: whether Data Cloud takes the token says more than whether there is a refresh token
        const token = await exchangeDataCloudToken(rt.deps.fetch, core, rt.hostSuffixes, now);
        if (core.refreshToken === undefined) {
            return renderPage(
                400,
                'The org gave no refresh token',
                'Data Cloud accepted the sign-in, but without a refresh token the Worker cannot keep it. Add the scope "Perform requests at any time (refresh_token, offline_access)" to the connected app.',
                [['Salesforce token', describeCoreToken(core)]],
            );
        }
        await rt.store.putGrant(grantId, {
            org: pending.org,
            consumerKey: pending.consumerKey,
            database: pending.database,
            refreshToken: core.refreshToken,
            user: core.id,
            clientId: q.clientId,
            createdAt: now,
        });
        await rt.store.putDataCloudToken(grantId, token, now);
    } catch (e) {
        return renderPage(502, 'The sign-in failed', message(e));
    }
    const issued = randomToken();
    await rt.store.putCode(issued, { grant: grantId, clientId: q.clientId, redirectUri: q.redirectUri, challenge: q.challenge, resource: q.resource, scope: q.scope });
    return redirectToClient(rt, q.redirectUri, q.state, { code: issued });
}

// The tokens of the Worker

/// The claim of an access token: the grant, the client, the resource, the expiry
interface AccessClaim {
    g: string;
    c: string;
    a: string;
    e: number;
}

/// The claim of a refresh token, valid as long as its grant
interface RefreshClaim {
    g: string;
    c: string;
    a: string;
}

async function issueTokens(rt: Runtime, grant: string, clientId: string, refreshToken?: string): Promise<Response> {
    const resource = urls(rt.env).resource;
    const access: AccessClaim = { g: grant, c: clientId, a: resource, e: rt.deps.now() + ACCESS_TOKEN_TTL_SECONDS };
    return json({
        access_token: await signValue(rt.keys, 'access', access),
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        refresh_token: refreshToken ?? (await signValue(rt.keys, 'refresh', { g: grant, c: clientId, a: resource } satisfies RefreshClaim)),
        scope: SCOPE,
    });
}

async function s256(verifier: string): Promise<string> {
    return base64UrlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

// POST /token
export async function token(request: Request, rt: Runtime): Promise<Response> {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return oauthError('invalid_request', 'The request is too large.');
    const form = new URLSearchParams(text);
    const resource = form.get('resource');
    if (resource !== null && resource !== urls(rt.env).resource) return oauthError('invalid_target', `Tokens are only issued for ${urls(rt.env).resource}.`);
    switch (form.get('grant_type')) {
        case 'authorization_code': {
            const code = form.get('code');
            const issued = code === null ? null : await rt.store.takeCode(code);
            if (issued === null) return oauthError('invalid_grant', 'The code is unknown, expired or used.');
            if (form.get('client_id') !== issued.clientId) return oauthError('invalid_grant', 'The code was issued to another client.');
            const redirectUri = form.get('redirect_uri');
            if (redirectUri !== null && redirectUri !== issued.redirectUri) return oauthError('invalid_grant', 'The redirect URI differs from the authorization request.');
            const verifier = form.get('code_verifier');
            if (verifier === null || (await s256(verifier)) !== issued.challenge) return oauthError('invalid_grant', 'The code verifier does not match.');
            if ((await rt.store.getGrant(issued.grant)) === null) return oauthError('invalid_grant', 'The sign-in is gone.');
            return issueTokens(rt, issued.grant, issued.clientId);
        }
        case 'refresh_token': {
            const refreshToken = form.get('refresh_token') ?? '';
            const claim = await verifyValue<RefreshClaim>(rt.keys, 'refresh', refreshToken);
            if (claim === null || claim.a !== urls(rt.env).resource) return oauthError('invalid_grant', 'The refresh token is not valid.');
            const clientId = form.get('client_id');
            if (clientId !== null && clientId !== claim.c) return oauthError('invalid_grant', 'The refresh token was issued to another client.');
            const grant = await rt.store.getGrant(claim.g);
            if (grant === null) return oauthError('invalid_grant', 'The sign-in has expired or was revoked, sign in again.');
            // Every refresh keeps the grant for another GRANT_TTL_SECONDS
            await rt.store.putGrant(claim.g, grant);
            return issueTokens(rt, claim.g, claim.c, refreshToken);
        }
        default:
            return oauthError('unsupported_grant_type', 'The grants are authorization_code and refresh_token.');
    }
}

/// The grant of a bearer token: the id, `invalid` for a token that is not (or no longer) valid, null without a token
export async function authenticate(request: Request, rt: Runtime): Promise<{ grant: string } | 'invalid' | null> {
    const header = request.headers.get('authorization');
    if (header === null) return null;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    if (match === null) return 'invalid';
    const claim = await verifyValue<AccessClaim>(rt.keys, 'access', match[1]);
    if (claim === null || claim.e <= rt.deps.now() || claim.a !== urls(rt.env).resource) return 'invalid';
    return { grant: claim.g };
}

/// The challenge of a request without a valid token (RFC 6750, RFC 9728)
export function wwwAuthenticate(rt: Runtime, error?: { code: string; description: string }): string {
    const parts = [`resource_metadata="${urls(rt.env).resourceMetadata}"`, `scope="${SCOPE}"`];
    if (error !== undefined) parts.push(`error="${error.code}"`, `error_description="${error.description.replaceAll('"', "'")}"`);
    return `Bearer ${parts.join(', ')}`;
}
