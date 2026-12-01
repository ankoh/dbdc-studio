import { describe, expect, it } from 'vitest';

import { base64UrlEncode, hmacSha256Hex } from '../../dbdc-studio-worker-common/src/crypto.js';
import { buildLinkUrl, entityId, parseQueryLink } from './link.js';
import { handleRequest, typedSql, type Dependencies, type Env } from './worker.js';
import type { KeyValueStore } from './store.js';

const APP = 'https://dev.dbdc.studio';
const WORKER = 'https://slack.dbdc.studio';
const ORG = 'https://acme.my.salesforce.com';
const DC = 'https://tenant.c360a.salesforce.com';
const KEY = '3MVG9consumer.key';
const NOW = 1_800_000_000;
const SUFFIXES = ['salesforce.com', 'force.com'];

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

interface Call {
    url: string;
    params: URLSearchParams;
    authorization: string | null;
}

interface OrgBehavior {
    refresh?: { status: number; body: object };
    code?: { status: number; body: object };
}

function harness(org: OrgBehavior = {}) {
    const kv = new MemoryKV();
    const env: Env = {
        CHANNEL: 'dev',
        APP_ORIGIN: APP,
        WORKER_ORIGIN: WORKER,
        ORG_HOST_SUFFIXES: SUFFIXES.join(','),
        COMMAND: '/dbdc-dev',
        LOGIN_SCOPES: 'api cdp_query_api refresh_token',
        SLACK_SIGNING_SECRET: 'signing-secret',
        SLACK_BOT_TOKEN: 'xoxb-test',
        TOKEN_SECRET: 'a-token-secret-of-at-least-32-characters',
        TOKENS: kv,
    };
    const calls: Call[] = [];
    const pending: Promise<unknown>[] = [];
    let now = NOW;
    const json = (body: object, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const deps: Dependencies = {
        now: () => now,
        fetch: async (input, init) => {
            const url = String(input);
            const params = new URLSearchParams(String(init?.body ?? ''));
            calls.push({ url, params, authorization: new Headers(init?.headers).get('authorization') });
            if (url.startsWith('https://slack.com/api/')) return json(result.slack(url.slice('https://slack.com/api/'.length), params));
            if (url === `${ORG}/services/oauth2/token`) {
                if (params.get('grant_type') === 'authorization_code') {
                    const r = org.code ?? {
                        status: 200,
                        body: { access_token: 'core-1', refresh_token: 'refresh-1', instance_url: ORG, id: `${ORG}/id/00D/005` },
                    };
                    return json(r.body, r.status);
                }
                const r = org.refresh ?? { status: 200, body: { access_token: 'core-2', instance_url: ORG } };
                return json(r.body, r.status);
            }
            if (url === `${ORG}/services/a360/token`) {
                if (result.a360 !== undefined) return json(result.a360.body, result.a360.status);
                return json({ access_token: DC_JWT, instance_url: 'tenant.c360a.salesforce.com', expires_in: 7200 });
            }
            return json({ error: 'unexpected' }, 500);
        },
    };
    const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p) };
    const result = {
        /// The answer of the Data Cloud token exchange, a token if not set
        a360: undefined as { status: number; body: object } | undefined,
        /// The answer of Slack to a call
        slack: (_method: string, _params: URLSearchParams): object => ({ ok: true }),
        env,
        kv,
        calls,
        setNow(t: number) {
            now = t;
        },
        slackCalls(method: string) {
            return calls.filter(c => c.url === `https://slack.com/api/${method}`);
        },
        async send(request: Request) {
            const response = await handleRequest(request, env, ctx, deps);
            await Promise.all(pending.splice(0));
            return response;
        },
    };
    return result;
}

async function signed(path: string, body: string, contentType: string, options: { secret?: string; timestamp?: number; headers?: Record<string, string> } = {}) {
    const timestamp = String(options.timestamp ?? NOW);
    const signature = `v0=${await hmacSha256Hex(options.secret ?? 'signing-secret', `v0:${timestamp}:${body}`)}`;
    return new Request(`${WORKER}${path}`, {
        method: 'POST',
        headers: { 'content-type': contentType, 'x-slack-request-timestamp': timestamp, 'x-slack-signature': signature, ...options.headers },
        body,
    });
}

const event = (payload: object, options?: Parameters<typeof signed>[3]) =>
    signed('/dev/events', JSON.stringify(payload), 'application/json', options);
const command = (fields: Record<string, string>) =>
    signed('/dev/commands', new URLSearchParams({ team_id: 'T1', user_id: 'U1', command: '/dbdc-dev', ...fields }).toString(), 'application/x-www-form-urlencoded');

const SQL = 'select name, revenue\nfrom accounts\norder by revenue desc';
const LINK = buildLinkUrl(APP, { org: ORG, consumerKey: KEY, database: 'sales', sql: SQL });

function linkShared(urls: string[]) {
    return {
        type: 'event_callback',
        team_id: 'T1',
        event: { type: 'link_shared', user: 'U1', channel: 'C1', message_ts: '1.2', unfurl_id: 'UF1', source: 'conversations_history', links: urls.map(url => ({ url, domain: 'dev.dbdc.studio' })) },
    };
}

function detailsRequested(url: string, user = 'U2') {
    return {
        type: 'event_callback',
        team_id: 'T1',
        event: { type: 'entity_details_requested', user, trigger_id: 'trigger-1', app_unfurl_url: url, entity_url: url, link: { url, domain: 'dev.dbdc.studio' } },
    };
}

type Entity = {
    url: string;
    external_ref: { id: string; type: string };
    entity_payload: { attributes: { title: { text: string }; full_size_preview: { preview_url?: string } }; custom_fields: { key: string; value: string }[] };
};

/// Run a viewer through the connect link of the side panel and the redirect of the org
async function connectViewer(h: ReturnType<typeof harness>, user = 'U2'): Promise<Response> {
    await h.send(await event(detailsRequested(LINK, user)));
    const auth = h.slackCalls('entity.presentDetails').at(-1)!.params.get('user_auth_url')!;
    const redirect = await h.send(new Request(auth));
    const authorize = new URL(redirect.headers.get('location')!);
    return h.send(new Request(`${WORKER}/dev/oauth?code=the-code&state=${authorize.searchParams.get('state')}`));
}

describe('query links', () => {
    it('normalizes a link and reads its parameters', () => {
        const sql = new URL(LINK).searchParams.get('sql')!;
        const link = parseQueryLink(`${APP}/embed?sql=${sql}&db=sales&key=${KEY}&org=${ORG}/#junk`, APP, SUFFIXES);
        expect(link).toMatchObject({ org: ORG, consumerKey: KEY, database: 'sales', sql: SQL, url: LINK });
    });

    it('rejects orgs on other hosts, other paths and other origins', () => {
        const at = (org: string) => buildLinkUrl(APP, { org, consumerKey: KEY, database: 'sales', sql: SQL });
        expect(parseQueryLink(at('https://evil.example'), APP, SUFFIXES)).toBeNull();
        expect(parseQueryLink(at('https://salesforce.com.evil.example'), APP, SUFFIXES)).toBeNull();
        expect(parseQueryLink(at('http://acme.my.salesforce.com'), APP, SUFFIXES)).toBeNull();
        expect(parseQueryLink(LINK.replace('/embed', '/other'), APP, SUFFIXES)).toBeNull();
        expect(parseQueryLink(LINK.replace(APP, 'https://dbdc.studio'), APP, SUFFIXES)).toBeNull();
        expect(parseQueryLink(LINK.replace('db=sales', 'db=sa%20les'), APP, SUFFIXES)).toBeNull();
    });
});

describe('the worker', () => {
    it('answers the url verification and rejects bad signatures', async () => {
        const h = harness();
        const ok = await h.send(await event({ type: 'url_verification', challenge: 'c-1' }));
        expect(await ok.text()).toBe('c-1');
        expect((await h.send(await event({ type: 'url_verification' }, { secret: 'wrong' }))).status).toBe(401);
        expect((await h.send(await event({ type: 'url_verification' }, { timestamp: NOW - 600 }))).status).toBe(401);
    });

    it('unfurls a query link without a preview URL', async () => {
        const h = harness();
        expect((await h.send(await event(linkShared([LINK, 'https://example.com'])))).status).toBe(200);
        const [call] = h.slackCalls('chat.unfurl');
        expect(call.authorization).toBe('Bearer xoxb-test');
        expect(call.params.get('unfurl_id')).toBe('UF1');
        const { entities } = JSON.parse(call.params.get('metadata')!) as { entities: Entity[] };
        expect(entities).toHaveLength(1);
        expect(entities[0].url).toBe(LINK);
        expect(entities[0].entity_payload.attributes.title.text).toBe('select name, revenue');
        expect(entities[0].entity_payload.attributes.full_size_preview.preview_url).toBeUndefined();
        expect(entities[0].entity_payload.custom_fields.find(f => f.key === 'org')?.value).toBe('acme.my.salesforce.com');
        expect(Object.keys(entities[0].entity_payload)).not.toContain('fields');
        expect(entities[0].external_ref.id).toBe(await entityId(parseQueryLink(LINK, APP, SUFFIXES)!));
    });

    it('unfurls a plain entity when Slack refuses the custom fields', async () => {
        const h = harness();
        h.slack = (_method, params) =>
            params.get('metadata')!.includes('custom_fields')
                ? { ok: false, error: 'error_processing_metadata', response_metadata: { messages: ['[ERROR] custom_fields'] } }
                : { ok: true };
        await h.send(await event(linkShared([LINK])));
        const calls = h.slackCalls('chat.unfurl');
        expect(calls).toHaveLength(2);
        expect(calls[1].params.get('metadata')).not.toContain('custom_fields');
        expect(calls[1].params.get('unfurl_id')).toBe('UF1');

        await h.send(await event(detailsRequested(LINK)));
        const details = h.slackCalls('entity.presentDetails');
        expect(details).toHaveLength(2);
        expect(details[1].params.get('user_auth_required')).toBe('true');
    });

    it('asks a viewer without a connection to connect', async () => {
        const h = harness();
        await h.send(await event(detailsRequested(LINK)));
        const [call] = h.slackCalls('entity.presentDetails');
        expect(call.params.get('trigger_id')).toBe('trigger-1');
        expect(call.params.get('user_auth_required')).toBe('true');
        const auth = new URL(call.params.get('user_auth_url')!);
        expect(auth.origin + auth.pathname).toBe(`${WORKER}/dev/connect`);
        const entity = JSON.parse(call.params.get('metadata')!) as Entity;
        expect(entity.entity_payload.attributes.full_size_preview.preview_url).toBeUndefined();
    });

    it('logs a viewer in with PKCE and keeps only encrypted tokens', async () => {
        const h = harness();
        await h.send(await event(detailsRequested(LINK)));
        const auth = h.slackCalls('entity.presentDetails')[0].params.get('user_auth_url')!;
        const redirect = await h.send(new Request(auth));
        expect(redirect.status).toBe(302);
        const authorize = new URL(redirect.headers.get('location')!);
        expect(authorize.origin + authorize.pathname).toBe(`${ORG}/services/oauth2/authorize`);
        expect(authorize.searchParams.get('client_id')).toBe(KEY);
        expect(authorize.searchParams.get('redirect_uri')).toBe(`${WORKER}/dev/oauth`);
        expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
        expect(authorize.searchParams.get('scope')).toBe('api cdp_query_api refresh_token');

        const done = await h.send(new Request(`${WORKER}/dev/oauth?code=the-code&state=${authorize.searchParams.get('state')}`));
        expect(done.status).toBe(200);
        expect(await done.text()).toContain('Connected');
        const exchange = h.calls.find(c => c.params.get('grant_type') === 'authorization_code')!;
        expect(exchange.params.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
        expect(exchange.params.get('redirect_uri')).toBe(`${WORKER}/dev/oauth`);

        const stored = [...h.kv.values.entries()].map(([k, v]) => `${k}=${v.value}`).join('\n');
        expect(stored).toContain('conn:T1:U2:');
        expect(stored).not.toContain('refresh-1');
        expect(stored).not.toContain(DC_JWT);
        // The login is read once
        const again = await h.send(new Request(`${WORKER}/dev/oauth?code=the-code&state=${authorize.searchParams.get('state')}`));
        expect(again.status).toBe(400);
    });

    it('gives a connected viewer the preview URL with the Data Cloud JWT in the fragment', async () => {
        const h = harness();
        await connectViewer(h);
        await h.send(await event(detailsRequested(`${LINK}#hyper=https://evil.example&token=x`)));
        const call = h.slackCalls('entity.presentDetails').at(-1)!;
        expect(call.params.get('user_auth_required')).toBeNull();
        const entity = JSON.parse(call.params.get('metadata')!) as Entity;
        const preview = new URL(entity.entity_payload.attributes.full_size_preview.preview_url!);
        expect(preview.origin + preview.pathname + preview.search).toBe(LINK);
        const fragment = new URLSearchParams(preview.hash.slice(1));
        expect(fragment.get('hyper')).toBe(DC);
        expect(fragment.get('token')).toBe(DC_JWT);
        // The token of the login is cached: no refresh yet
        expect(h.calls.filter(c => c.params.get('grant_type') === 'refresh_token')).toHaveLength(0);
    });

    it('refreshes the core token once the cached Data Cloud JWT expires', async () => {
        const h = harness();
        await connectViewer(h);
        h.setNow(NOW + 7200);
        await h.send(await event(detailsRequested(LINK), { timestamp: NOW + 7200 }));
        const refresh = h.calls.filter(c => c.params.get('grant_type') === 'refresh_token');
        expect(refresh).toHaveLength(1);
        expect(refresh[0].params.get('refresh_token')).toBe('refresh-1');
        const entity = JSON.parse(h.slackCalls('entity.presentDetails').at(-1)!.params.get('metadata')!) as Entity;
        expect(entity.entity_payload.attributes.full_size_preview.preview_url).toContain('token=');
    });

    it('asks to connect again when the refresh token was revoked', async () => {
        const h = harness({ refresh: { status: 400, body: { error: 'invalid_grant', error_description: 'expired access/refresh token' } } });
        await connectViewer(h);
        h.setNow(NOW + 7200);
        await h.send(await event(detailsRequested(LINK), { timestamp: NOW + 7200 }));
        expect(h.slackCalls('entity.presentDetails').at(-1)!.params.get('user_auth_required')).toBe('true');
        expect([...h.kv.values.keys()].some(k => k.startsWith('conn:'))).toBe(false);
    });

    it('keeps the tokens of viewers apart', async () => {
        const h = harness();
        await connectViewer(h, 'U2');
        await h.send(await event(detailsRequested(LINK, 'U3')));
        expect(h.slackCalls('entity.presentDetails').at(-1)!.params.get('user_auth_required')).toBe('true');
    });

    it('rejects a tampered or expired connect link', async () => {
        const h = harness();
        await h.send(await event(detailsRequested(LINK)));
        const auth = new URL(h.slackCalls('entity.presentDetails')[0].params.get('user_auth_url')!);
        const [payload, mac] = auth.searchParams.get('s')!.split('.');
        const forged = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
        forged.u = 'U9';
        auth.searchParams.set('s', `${base64UrlEncode(new TextEncoder().encode(JSON.stringify(forged)))}.${mac}`);
        expect((await h.send(new Request(auth))).status).toBe(400);

        const valid = h.slackCalls('entity.presentDetails')[0].params.get('user_auth_url')!;
        h.setNow(NOW + 31 * 60);
        expect((await h.send(new Request(valid))).status).toBe(400);
    });

    it('names the scopes of the Salesforce token when the Data Cloud exchange fails', async () => {
        const h = harness({ code: { status: 200, body: { access_token: 'core-1', refresh_token: 'refresh-1', instance_url: ORG, scope: 'api refresh_token full' } } });
        h.a360 = { status: 400, body: { error: 'invalid_scope', error_description: 'the requested scope is not allowed' } };
        const done = await connectViewer(h);
        expect(done.status).toBe(502);
        expect(await done.text()).toContain('invalid_scope: the requested scope is not allowed (Salesforce token scopes: api refresh_token full, format: opaque)');
    });

    it('tells a JWT-based core token apart from an opaque one', async () => {
        const h = harness({ code: { status: 200, body: { access_token: jwt({ sub: '005' }), refresh_token: 'refresh-1', instance_url: ORG, scope: 'api cdp_api' } } });
        h.a360 = { status: 400, body: { error: 'invalid_request' } };
        expect(await (await connectViewer(h)).text()).toContain('format: JWT');
    });

    it('diagnoses a login with chosen scopes without keeping anything', async () => {
        const h = harness({
            code: { status: 200, body: { access_token: 'core-1', refresh_token: 'refresh-1', instance_url: ORG, scope: 'refresh_token api cdp_api' } },
            refresh: { status: 200, body: { access_token: 'core-2', instance_url: ORG, scope: 'refresh_token api cdp_api' } },
        });
        await h.send(await command({ text: `connect ${ORG} ${KEY} sales` }));
        const reply = (await (await h.send(await command({ text: 'scopes api, cdp_api refresh_token' }))).json()) as { text: string };
        const link = /(https:\/\/slack\.dbdc\.studio\/dev\/connect\?s=\S+)/.exec(reply.text)![1];
        const authorize = new URL((await h.send(new Request(link))).headers.get('location')!);
        expect(authorize.searchParams.get('scope')).toBe('api cdp_api refresh_token');
        h.a360 = { status: 400, body: { error: 'invalid_scope', error_description: 'the requested scope is not allowed' } };
        const page = await (await h.send(new Request(`${WORKER}/dev/oauth?code=c&state=${authorize.searchParams.get('state')}`))).text();
        expect(page).toContain('Diagnosis');
        expect(page).toContain('scopes: refresh_token api cdp_api, format: opaque');
        expect(page).toContain('Exchange of the refreshed token');
        expect(page).toContain('invalid_scope');
        for (const secret of ['core-1', 'core-2', 'refresh-1']) expect(page).not.toContain(secret);
        expect([...h.kv.values.keys()].filter(k => k.startsWith('conn:') || k.startsWith('dc:'))).toEqual([]);
    });

    it('rejects a scope that is not a name', async () => {
        const h = harness();
        await h.send(await command({ text: `connect ${ORG} ${KEY}` }));
        const reply = (await (await h.send(await command({ text: 'scopes api <script>' }))).json()) as { text: string };
        expect(reply.text).toContain('A scope is a name');
    });

    it('fails the login without a refresh token', async () => {
        const h = harness({ code: { status: 200, body: { access_token: 'core-1', instance_url: ORG } } });
        const done = await connectViewer(h);
        expect(done.status).toBe(400);
        expect(await done.text()).toContain('refresh_token');
    });

    it('posts a query link with the slash command after a connect', async () => {
        const h = harness();
        const first = (await (await h.send(await command({ text: 'select 1' }))).json()) as { response_type: string; text: string };
        expect(first.response_type).toBe('ephemeral');
        expect(first.text).toContain('Pick an org first');

        const connect = (await (await h.send(await command({ text: `connect ${ORG} ${KEY} sales` }))).json()) as { text: string };
        expect(connect.text).toContain(`${WORKER}/dev/connect?s=`);

        const posted = (await (await h.send(await command({ text: SQL }))).json()) as { response_type: string; text: string };
        expect(posted.response_type).toBe('in_channel');
        expect(posted.text).toBe(LINK);
    });

    it('posts the SQL as it was typed, without the smart quotes and escapes of Slack', async () => {
        const h = harness();
        await h.send(await command({ text: `connect ${ORG} ${KEY} sales` }));
        const typed = "select * from external(\u2018https://data.dashql.app/tpch-0.01/v1/lineitem.parquet\u2019) where l_quantity &lt; 5 limit 1000;";
        const posted = (await (await h.send(await command({ text: typed }))).json()) as { text: string };
        const link = parseQueryLink(posted.text, APP, SUFFIXES);
        expect(link?.sql).toBe("select * from external('https://data.dashql.app/tpch-0.01/v1/lineitem.parquet') where l_quantity < 5 limit 1000;");
    });

    it('undoes smart punctuation and code formatting in the SQL of a command', () => {
        expect(typedSql('select \u201Ca b\u201D from t \u2014 note')).toBe('select "a b" from t -- note');
        expect(typedSql("`select 'x'`")).toBe("select 'x'");
        expect(typedSql('```sql\nselect 1 &amp;&amp; 2\n```')).toBe('select 1 && 2');
        expect(typedSql('&amp;lt;')).toBe('&lt;');
    });

    it('refuses a slash command for an org on another host', async () => {
        const h = harness();
        const reply = (await (await h.send(await command({ text: `connect https://evil.example ${KEY}` }))).json()) as { text: string };
        expect(reply.text).toContain('https URL on');
    });

    it('fails closed without its secret', async () => {
        const h = harness();
        h.env.TOKEN_SECRET = '';
        expect((await h.send(await event({ type: 'url_verification', challenge: 'c' }))).status).toBe(500);
    });
});
