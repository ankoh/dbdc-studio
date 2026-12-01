// The MCP server of DBDC Studio as a Cloudflare Worker: a tool that runs a query on Database.com as the signed-in user
// and shows its result in an MCP App that frames the embed of the app, see docs/design/mcp.md.
//
// One Worker per channel on its own path of mcp.dbdc.studio, e.g. /dev/*:
//   POST /dev/mcp                 the MCP endpoint, see mcp.ts
//   GET  /dev/authorize, POST     the sign-in of a client's user, see oauth.ts
//   GET  /dev/oauth               the redirect of the org
//   POST /dev/token, /dev/register
//   GET  /dev/health
// and the metadata documents of RFC 9728 and RFC 8414, whose paths start at the root:
//   GET  /.well-known/oauth-protected-resource/dev/mcp, /.well-known/oauth-protected-resource
//   GET  /.well-known/oauth-authorization-server/dev, /dev/.well-known/oauth-authorization-server

import { deriveKeys } from '../../dbdc-studio-worker-common/src/crypto.js';
import { parseHostSuffixes } from '../../dbdc-studio-worker-common/src/origin.js';
import { message, type Dependencies, type Env, type Runtime } from './env.js';
import { answer, type Caller } from './mcp.js';
import {
    authenticate,
    authorizationServerMetadata,
    continueAuthorization,
    CORS_HEADERS,
    finishOrgLogin,
    protectedResourceMetadata,
    register,
    startAuthorization,
    token,
    wwwAuthenticate,
} from './oauth.js';
import { McpStore } from './store.js';

export type { Dependencies, Env };

/// The HKDF salt of the keys of this Worker, the stored tokens can't be read with another one
const KEY_SALT = 'dbdc-studio-mcp';
/// A JSON-RPC message of a client is small, anything larger is refused
const MAX_BODY_BYTES = 64 * 1024;

const defaultDependencies: Dependencies = {
    fetch: (input, init) => fetch(input, init),
    now: () => Math.floor(Date.now() / 1000),
};

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleRequest(request, env, defaultDependencies);
    },
};

function methodNotAllowed(allow: string): Response {
    return new Response('method not allowed\n', { status: 405, headers: { allow, ...CORS_HEADERS } });
}

export async function handleRequest(request: Request, env: Env, deps: Dependencies): Promise<Response> {
    const path = new URL(request.url).pathname;
    const base = `/${env.CHANNEL}`;
    if (path === `${base}/health` && request.method === 'GET') {
        return new Response('ok\n', { headers: { 'content-type': 'text/plain' } });
    }
    const wellKnown: Record<string, 'resource' | 'server'> = {
        [`/.well-known/oauth-protected-resource${base}/mcp`]: 'resource',
        // ChatGPT asks at the root. The route of /.well-known/* belongs to one channel, see wrangler.jsonc.
        '/.well-known/oauth-protected-resource': 'resource',
        [`/.well-known/oauth-authorization-server${base}`]: 'server',
        [`${base}/.well-known/oauth-authorization-server`]: 'server',
    };
    const routes = [`${base}/mcp`, `${base}/authorize`, `${base}/oauth`, `${base}/token`, `${base}/register`];
    if (wellKnown[path] === undefined && !routes.includes(path)) {
        return new Response('not found\n', { status: 404 });
    }
    if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    let rt: Runtime;
    try {
        const keys = await deriveKeys(env.TOKEN_SECRET ?? '', KEY_SALT);
        const redirectHosts = parseHostSuffixes(env.CLIENT_REDIRECT_HOSTS ?? '');
        rt = {
            env,
            deps,
            keys,
            store: new McpStore(env.TOKENS, keys),
            hostSuffixes: parseHostSuffixes(env.ORG_HOST_SUFFIXES ?? ''),
            redirectHosts: redirectHosts.length === 0 ? null : redirectHosts,
        };
    } catch (e) {
        console.error(`misconfigured: ${message(e)}`);
        return new Response('misconfigured\n', { status: 500 });
    }
    const document = wellKnown[path];
    if (document !== undefined) {
        if (request.method !== 'GET') return methodNotAllowed('GET');
        return document === 'resource' ? protectedResourceMetadata(rt) : authorizationServerMetadata(rt);
    }
    switch (path) {
        case `${base}/authorize`:
            if (request.method === 'GET') return startAuthorization(request, rt);
            if (request.method === 'POST') return continueAuthorization(request, rt);
            return methodNotAllowed('GET, POST');
        case `${base}/oauth`:
            return request.method === 'GET' ? finishOrgLogin(request, rt) : methodNotAllowed('GET');
        case `${base}/token`:
            return request.method === 'POST' ? token(request, rt) : methodNotAllowed('POST');
        case `${base}/register`:
            return request.method === 'POST' ? register(request, rt) : methodNotAllowed('POST');
        default:
            // No stream of server messages: GET is not offered
            return request.method === 'POST' ? handleMcp(request, rt) : methodNotAllowed('POST');
    }
}

function unauthorized(rt: Runtime, description: string): Response {
    return new Response(`${description}\n`, {
        status: 401,
        headers: { 'www-authenticate': wwwAuthenticate(rt, { code: 'invalid_token', description }), ...CORS_HEADERS },
    });
}

function rpc(body: object, status = 200): Response {
    return Response.json({ jsonrpc: '2.0', ...body }, { status, headers: CORS_HEADERS });
}

async function handleMcp(request: Request, rt: Runtime): Promise<Response> {
    // A token that isn't valid gets a 401 on every method, so that the client refreshes it or signs in again
    const auth = await authenticate(request, rt);
    let caller: Caller = null;
    if (auth === 'invalid') return unauthorized(rt, 'The token is not valid or has expired.');
    if (auth !== null) {
        const grant = await rt.store.getGrant(auth.grant);
        if (grant === null) return unauthorized(rt, 'The sign-in has expired or was revoked.');
        caller = { grantId: auth.grant, grant };
    }
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return rpc({ id: null, error: { code: -32600, message: 'Request too large' } }, 413);
    let call: { id?: string | number; method?: string; params?: Record<string, unknown> };
    try {
        call = JSON.parse(text);
    } catch {
        return rpc({ id: null, error: { code: -32700, message: 'Parse error' } }, 400);
    }
    // A notification or a response of the client needs no answer
    if (call?.id === undefined || typeof call.method !== 'string') {
        return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return rpc({ id: call.id, ...(await answer(call.method, call.params ?? {}, caller, rt)) });
}
