import { describe, expect, it } from 'vitest';

import { base64UrlEncode } from '../../dbdc-studio-worker-common/src/crypto.js';
import type { KeyValueStore } from '../../dbdc-studio-worker-common/src/kv.js';
import { PROTOCOL_VERSIONS, queryLink, TOOL_NAME } from './mcp.js';
import { ACCESS_TOKEN_TTL_SECONDS } from './oauth.js';
import { VIEW_URI } from './view.js';
import { handleRequest, type Dependencies, type Env } from './worker.js';

const APP = 'https://dev.dbdc.studio';
const WORKER = 'https://mcp.dbdc.studio';
const RESOURCE = `${WORKER}/dev/mcp`;
const ISSUER = `${WORKER}/dev`;
const ORG = 'https://acme.my.salesforce.com';
const KEY = '3MVG9consumer.key';
const NOW = 1_800_000_000;
const CHATGPT_CLIENT = 'https://chatgpt.com/oauth/client.json';
const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';

class MemoryKV implements KeyValueStore {
    readonly values = new Map<string, { value: string; ttl?: number }>();
    async get(key: string) {
        return this.values.get(key)?.value ?? null;
    }
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
        this.values.set(key, { value, ttl: options?.expirationTtl });
    }
    async delete(key: string) {
        this.values.delete(key);
    }
}

function jwt(payload: object): string {
    const part = (o: object) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(o)));
    return `${part({ alg: 'RS256' })}.${part(payload)}.c2ln`;
}

const DC_JWT = jwt({ audienceTenantId: 'a360/prod/tenant', exp: NOW + 7200 });

async function s256(verifier: string): Promise<string> {
    return base64UrlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

const VERIFIER = 'a-code-verifier-of-the-client-that-is-long-enough-0123456789';

function harness() {
    const kv = new MemoryKV();
    const env: Env = {
        CHANNEL: 'dev',
        APP_ORIGIN: APP,
        WORKER_ORIGIN: WORKER,
        ORG_HOST_SUFFIXES: 'salesforce.com,force.com',
        LOGIN_SCOPES: 'api cdp_query_api refresh_token',
        CLIENT_REDIRECT_HOSTS: 'chatgpt.com',
        TOKEN_SECRET: 'a-token-secret-of-at-least-32-characters',
        TOKENS: kv,
    };
    const calls: { url: string; params: URLSearchParams }[] = [];
    let now = NOW;
    const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const org = {
        code: { status: 200, body: { access_token: 'core-1', refresh_token: 'refresh-1', instance_url: ORG, id: `${ORG}/id/00D/005` } as object },
        refresh: { status: 200, body: { access_token: 'core-2', instance_url: ORG } as object },
        a360: { status: 200, body: { access_token: DC_JWT, instance_url: 'tenant.c360a.salesforce.com', expires_in: 7200 } as object },
    };
    const deps: Dependencies = {
        now: () => now,
        fetch: async (input, init) => {
            const url = String(input);
            const params = new URLSearchParams(String(init?.body ?? ''));
            calls.push({ url, params });
            if (url === CHATGPT_CLIENT) {
                return json({ client_id: CHATGPT_CLIENT, client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' });
            }
            if (url === `${ORG}/services/oauth2/token`) {
                const r = params.get('grant_type') === 'authorization_code' ? org.code : org.refresh;
                return json(r.body, r.status);
            }
            if (url === `${ORG}/services/a360/token`) return json(org.a360.body, org.a360.status);
            return json({ error: 'unexpected' }, 404);
        },
    };
    const send = (request: Request) => handleRequest(request, env, deps);
    return {
        env,
        kv,
        org,
        calls,
        send,
        setNow(t: number) {
            now = t;
        },
        get: (path: string, headers: Record<string, string> = {}) => send(new Request(`${WORKER}${path}`, { headers })),
        form: (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
            send(
                new Request(`${WORKER}${path}`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
                    body: new URLSearchParams(fields).toString(),
                }),
            ),
        rpc: async (method: string, params: object = {}, token?: string) => {
            const response = await send(
                new Request(`${WORKER}/dev/mcp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
                    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
                }),
            );
            return { response, body: response.status === 200 ? ((await response.json()) as { id: number; result?: Record<string, unknown>; error?: { code: number } }) : null };
        },
    };
}

type Harness = ReturnType<typeof harness>;

function cookieOf(response: Response, name: string): string {
    const header = response.headers.get('set-cookie') ?? '';
    const match = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=([^;]*)`).exec(header);
    if (match === null) throw new Error(`no cookie ${name} in ${header}`);
    return `${name}=${match[1]}`;
}

function hiddenRequest(html: string): string {
    const match = /name="request" value="([^"]*)"/.exec(html);
    if (match === null) throw new Error('no request field');
    return match[1].replaceAll('&amp;', '&').replaceAll('&quot;', '"');
}

async function authorizeUrl(params: Record<string, string> = {}) {
    return `/dev/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: CHATGPT_CLIENT,
        redirect_uri: CHATGPT_REDIRECT,
        state: 'st-1',
        code_challenge: await s256(VERIFIER),
        code_challenge_method: 'S256',
        scope: 'query',
        resource: RESOURCE,
        ...params,
    }).toString()}`;
}

/// The whole sign-in of a client: the page, the org, the code. The redirect to the client.
async function signIn(h: Harness, clientParams: Record<string, string> = {}): Promise<URL> {
    const page = await h.get(await authorizeUrl(clientParams));
    expect(page.status).toBe(200);
    const html = await page.text();
    const toOrg = await h.form(
        '/dev/authorize',
        { request: hiddenRequest(html), org: 'acme.my.salesforce.com', consumer_key: KEY, database: 'sales' },
        { cookie: cookieOf(page, '__Host-dbdc-mcp-csrf') },
    );
    expect(toOrg.status).toBe(302);
    const orgLogin = new URL(toOrg.headers.get('location') ?? '');
    expect(orgLogin.origin + orgLogin.pathname).toBe(`${ORG}/services/oauth2/authorize`);
    const back = await h.get(`/dev/oauth?code=org-code&state=${orgLogin.searchParams.get('state')}`);
    expect(back.status).toBe(302);
    return new URL(back.headers.get('location') ?? '');
}

async function tokens(h: Harness, client = CHATGPT_CLIENT, redirect = CHATGPT_REDIRECT, params: Record<string, string> = {}) {
    const back = await signIn(h, client === CHATGPT_CLIENT ? {} : { client_id: client, redirect_uri: redirect });
    const response = await h.form('/dev/token', {
        grant_type: 'authorization_code',
        code: back.searchParams.get('code') ?? '',
        redirect_uri: redirect,
        client_id: client,
        code_verifier: VERIFIER,
        resource: RESOURCE,
        ...params,
    });
    return { response, body: (await response.json()) as Record<string, unknown> };
}

describe('metadata', () => {
    it('names the resource and the authorization server', async () => {
        const h = harness();
        for (const path of ['/.well-known/oauth-protected-resource/dev/mcp', '/.well-known/oauth-protected-resource']) {
            const body = (await (await h.get(path)).json()) as Record<string, unknown>;
            expect(body.resource).toBe(RESOURCE);
            expect(body.authorization_servers).toEqual([ISSUER]);
        }
        for (const path of ['/.well-known/oauth-authorization-server/dev', '/dev/.well-known/oauth-authorization-server']) {
            const body = (await (await h.get(path)).json()) as Record<string, unknown>;
            expect(body).toMatchObject({
                issuer: ISSUER,
                authorization_endpoint: `${ISSUER}/authorize`,
                token_endpoint: `${ISSUER}/token`,
                registration_endpoint: `${ISSUER}/register`,
                code_challenge_methods_supported: ['S256'],
                client_id_metadata_document_supported: true,
                authorization_response_iss_parameter_supported: true,
            });
        }
        expect((await h.get('/.well-known/oauth-authorization-server/stable')).status).toBe(404);
    });
});

describe('MCP', () => {
    it('answers initialize and lists the tool and the view without a token', async () => {
        const h = harness();
        const init = await h.rpc('initialize', { protocolVersion: '2025-06-18' });
        expect(init.body?.result?.protocolVersion).toBe('2025-06-18');
        expect((await h.rpc('initialize', { protocolVersion: '1999-01-01' })).body?.result?.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
        const tools = (await h.rpc('tools/list')).body?.result?.tools as Record<string, unknown>[];
        expect(tools.map(t => t.name)).toEqual([TOOL_NAME]);
        expect(tools[0]._meta).toMatchObject({ ui: { resourceUri: VIEW_URI }, securitySchemes: [{ type: 'oauth2', scopes: ['query'] }] });
        const read = (await h.rpc('resources/read', { uri: VIEW_URI })).body?.result?.contents as Record<string, unknown>[];
        expect(read[0].mimeType).toBe('text/html;profile=mcp-app');
        expect(read[0]._meta).toEqual({ ui: { csp: { frameDomains: [APP] }, prefersBorder: true } });
        expect(read[0].text).toContain('"embedPrefix":"https://dev.dbdc.studio/embed?"');
        expect(read[0].text).toContain('ui/notifications/tool-result');
    });

    it('asks for a sign-in when run_query has no token', async () => {
        const h = harness();
        const { body } = await h.rpc('tools/call', { name: TOOL_NAME, arguments: { sql: 'select 1' } });
        expect(body?.result?.isError).toBe(true);
        const challenge = (body?.result?._meta as Record<string, string[]>)['mcp/www_authenticate'][0];
        expect(challenge).toContain(`resource_metadata="${WORKER}/.well-known/oauth-protected-resource/dev/mcp"`);
        expect(challenge).toContain('error="invalid_token"');
        expect(challenge).toContain('error_description=');
    });

    it('answers a token that is not valid with 401 and the challenge', async () => {
        const h = harness();
        const { response } = await h.rpc('tools/list', {}, 'not-a-token');
        expect(response.status).toBe(401);
        expect(response.headers.get('www-authenticate')).toContain('resource_metadata=');
    });
});

describe('sign-in', () => {
    it('signs a ChatGPT user in at the org and runs a query with a fresh Data Cloud token', async () => {
        const h = harness();
        const back = await signIn(h);
        expect(back.origin + back.pathname).toBe(CHATGPT_REDIRECT);
        expect(back.searchParams.get('state')).toBe('st-1');
        expect(back.searchParams.get('iss')).toBe(ISSUER);

        // The org login asked for the scopes of LOGIN_SCOPES with PKCE, and came back to the Worker
        const orgCode = h.calls.find(c => c.url === `${ORG}/services/oauth2/token`);
        expect(orgCode?.params.get('redirect_uri')).toBe(`${ISSUER}/oauth`);
        expect(orgCode?.params.get('code_verifier')).toBeTruthy();

        const response = await h.form('/dev/token', {
            grant_type: 'authorization_code',
            code: back.searchParams.get('code') ?? '',
            redirect_uri: CHATGPT_REDIRECT,
            client_id: CHATGPT_CLIENT,
            code_verifier: VERIFIER,
            resource: RESOURCE,
        });
        expect(response.status).toBe(200);
        const issued = (await response.json()) as Record<string, string | number>;
        expect(issued).toMatchObject({ token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_SECONDS, scope: 'query' });
        // The tokens of the Worker carry nothing of Salesforce
        for (const token of [issued.access_token, issued.refresh_token]) {
            expect(String(token)).not.toContain('refresh-1');
            expect(atob(String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))).not.toContain('refresh-1');
        }
        // Neither does KV in the clear
        for (const { value } of h.kv.values.values()) expect(value).not.toContain('refresh-1');

        const sql = 'select name from accounts';
        const { body } = await h.rpc('tools/call', { name: TOOL_NAME, arguments: { sql, title: 'Accounts' } }, String(issued.access_token));
        const result = body?.result as { content: { text: string }[]; structuredContent: Record<string, unknown>; _meta: { embedUrl: string } };
        const link = queryLink(APP, { org: ORG, consumerKey: KEY, database: 'sales', sql, title: 'Accounts' });
        expect(result.structuredContent).toMatchObject({ org: 'acme.my.salesforce.com', database: 'sales', sql, link });
        expect(result.content[0].text).toContain(link);
        // The token only in the _meta of the view, in the fragment of the embed URL
        expect(JSON.stringify(result.content) + JSON.stringify(result.structuredContent)).not.toContain(DC_JWT);
        const embed = new URL(result._meta.embedUrl);
        expect(embed.origin + embed.pathname).toBe(`${APP}/embed`);
        const fragment = new URLSearchParams(embed.hash.slice(1));
        expect(fragment.get('hyper')).toBe('https://tenant.c360a.salesforce.com');
        expect(fragment.get('token')).toBe(DC_JWT);
        // The token of the sign-in was cached: no refresh yet
        expect(h.calls.filter(c => c.params.get('grant_type') === 'refresh_token')).toHaveLength(0);
    });

    it('refreshes the Data Cloud token when the cached one runs out', async () => {
        const h = harness();
        const { body } = await tokens(h);
        h.setNow(NOW + 7200 - 60);
        h.org.a360.body = { access_token: jwt({ exp: NOW + 9 * 3600 }), instance_url: 'tenant.c360a.salesforce.com' };
        // The access token expired as well: refresh it first
        const refreshed = await h.form('/dev/token', { grant_type: 'refresh_token', refresh_token: String(body.refresh_token), client_id: CHATGPT_CLIENT });
        expect(refreshed.status).toBe(200);
        const access = String(((await refreshed.json()) as Record<string, unknown>).access_token);
        const call = await h.rpc('tools/call', { name: TOOL_NAME, arguments: { sql: 'select 1' } }, access);
        expect(call.body?.result?.isError).toBeUndefined();
        const refresh = h.calls.filter(c => c.params.get('grant_type') === 'refresh_token');
        expect(refresh).toHaveLength(1);
        expect(refresh[0].params.get('refresh_token')).toBe('refresh-1');
    });

    it('drops the grant when the org revoked the refresh token and asks for a new sign-in', async () => {
        const h = harness();
        const { body } = await tokens(h);
        h.setNow(NOW + 7200);
        h.org.refresh = { status: 400, body: { error: 'invalid_grant', error_description: 'expired access/refresh token' } };
        const access = String(
            ((await (await h.form('/dev/token', { grant_type: 'refresh_token', refresh_token: String(body.refresh_token) })).json()) as Record<string, unknown>)
                .access_token,
        );
        const call = await h.rpc('tools/call', { name: TOOL_NAME, arguments: { sql: 'select 1' } }, access);
        expect((call.body?.result?._meta as Record<string, unknown>)['mcp/www_authenticate']).toBeDefined();
        const again = await h.form('/dev/token', { grant_type: 'refresh_token', refresh_token: String(body.refresh_token) });
        expect(again.status).toBe(400);
        expect(((await again.json()) as Record<string, unknown>).error).toBe('invalid_grant');
    });

    it('expires the access token', async () => {
        const h = harness();
        const { body } = await tokens(h);
        h.setNow(NOW + ACCESS_TOKEN_TTL_SECONDS);
        expect((await h.rpc('tools/list', {}, String(body.access_token))).response.status).toBe(401);
    });

    it('takes a code once, with its verifier, from its client', async () => {
        const h = harness();
        const back = await signIn(h);
        const code = back.searchParams.get('code') ?? '';
        const exchange = (fields: Record<string, string>) =>
            h.form('/dev/token', { grant_type: 'authorization_code', code, client_id: CHATGPT_CLIENT, code_verifier: VERIFIER, ...fields });
        expect((await exchange({ code_verifier: `${VERIFIER}x` })).status).toBe(400);
        // The failed attempt used the code up
        expect((await exchange({})).status).toBe(400);

        const back2 = await signIn(h);
        const code2 = back2.searchParams.get('code') ?? '';
        const other = await h.form('/dev/token', { grant_type: 'authorization_code', code: code2, client_id: 'https://evil.example/client.json', code_verifier: VERIFIER });
        expect(((await other.json()) as Record<string, unknown>).error).toBe('invalid_grant');
    });

    it('registers a client with DCR and signs it in', async () => {
        const h = harness();
        const reg = await h.send(
            new Request(`${WORKER}/dev/register`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'client_secret_post' }),
            }),
        );
        expect(reg.status).toBe(201);
        const client = (await reg.json()) as Record<string, unknown>;
        expect(client.token_endpoint_auth_method).toBe('none');
        const { response } = await tokens(h, String(client.client_id), CHATGPT_REDIRECT);
        expect(response.status).toBe(200);
    });

    it('refuses redirect URIs off CLIENT_REDIRECT_HOSTS and unknown ones', async () => {
        const h = harness();
        const reg = await h.send(
            new Request(`${WORKER}/dev/register`, { method: 'POST', body: JSON.stringify({ redirect_uris: ['https://evil.example/cb'] }) }),
        );
        expect(reg.status).toBe(400);
        const page = await h.get(await authorizeUrl({ redirect_uri: 'https://chatgpt.com/elsewhere' }));
        expect(page.status).toBe(400);
        expect(page.headers.get('location')).toBeNull();
    });

    it('sends request errors back to the client with iss', async () => {
        const h = harness();
        const response = await h.get(await authorizeUrl({ code_challenge_method: 'plain' }));
        expect(response.status).toBe(302);
        const back = new URL(response.headers.get('location') ?? '');
        expect(back.searchParams.get('error')).toBe('invalid_request');
        expect(back.searchParams.get('iss')).toBe(ISSUER);
        expect(back.searchParams.get('state')).toBe('st-1');
    });

    it('refuses the form without the cookie of the page', async () => {
        const h = harness();
        const page = await h.get(await authorizeUrl());
        const html = await page.text();
        const post = await h.form('/dev/authorize', { request: hiddenRequest(html), org: ORG, consumer_key: KEY, database: 'default' });
        expect(post.status).toBe(403);
        const forged = await h.form(
            '/dev/authorize',
            { request: hiddenRequest(html).replace(/^./, 'x'), org: ORG, consumer_key: KEY, database: 'default' },
            { cookie: cookieOf(page, '__Host-dbdc-mcp-csrf') },
        );
        expect(forged.status).toBe(400);
    });

    it('asks again for an org that is not allowed and escapes what it shows', async () => {
        const h = harness();
        const page = await h.get(await authorizeUrl());
        const post = await h.form(
            '/dev/authorize',
            { request: hiddenRequest(await page.text()), org: 'https://evil.example', consumer_key: '"><script>', database: 'default' },
            { cookie: cookieOf(page, '__Host-dbdc-mcp-csrf') },
        );
        expect(post.status).toBe(400);
        const html = await post.text();
        expect(html).toContain('The org must be an https URL');
        expect(html).not.toContain('"><script>');
    });

    it('needs a refresh token from the org', async () => {
        const h = harness();
        h.org.code = { status: 200, body: { access_token: 'core-1', instance_url: ORG } };
        const page = await h.get(await authorizeUrl());
        const toOrg = await h.form(
            '/dev/authorize',
            { request: hiddenRequest(await page.text()), org: ORG, consumer_key: KEY, database: 'default' },
            { cookie: cookieOf(page, '__Host-dbdc-mcp-csrf') },
        );
        const state = new URL(toOrg.headers.get('location') ?? '').searchParams.get('state');
        const back = await h.get(`/dev/oauth?code=org-code&state=${state}`);
        expect(back.status).toBe(400);
        expect(await back.text()).toContain('no refresh token');
    });
});
