// The configuration of the Worker (wrangler.jsonc and its secrets) and what a request works with.

import type { Keys } from '../../dbdc-studio-worker-common/src/crypto.js';
import type { KeyValueStore } from '../../dbdc-studio-worker-common/src/kv.js';
import type { McpStore } from './store.js';

export interface Env {
    /// dev, stable or latest, the first segment of the paths of this Worker
    CHANNEL: string;
    /// The origin of the app whose embed the view frames, e.g. https://dev.dbdc.studio
    APP_ORIGIN: string;
    /// The origin of the Worker, e.g. https://mcp.dbdc.studio
    WORKER_ORIGIN: string;
    /// The hosts of the orgs and of their Data Cloud tenants, comma-separated suffixes, e.g. salesforce.com
    ORG_HOST_SUFFIXES: string;
    /// The scopes of the sign-in at the org, space-separated. The exchange for a Data Cloud token needs cdp_query_api, the
    /// Worker needs refresh_token. The connected app must grant every one of them.
    LOGIN_SCOPES?: string;
    /// The hosts that clients may redirect to after a sign-in, comma-separated suffixes, e.g. chatgpt.com. Any https
    /// host if not set.
    CLIENT_REDIRECT_HOSTS?: string;
    /// At least 32 random characters, the keys of the stored tokens and of the tokens and client ids the Worker signs
    TOKEN_SECRET: string;
    /// The grants and sign-ins, see store.ts
    TOKENS: KeyValueStore;
}

export interface Dependencies {
    fetch: typeof fetch;
    /// Seconds since the epoch
    now: () => number;
}

export interface Runtime {
    env: Env;
    deps: Dependencies;
    keys: Keys;
    store: McpStore;
    hostSuffixes: string[];
    /// The suffixes of CLIENT_REDIRECT_HOSTS, null if any host is allowed
    redirectHosts: string[] | null;
}

/// The paths of a channel and the identifiers derived from them
export function urls(env: Env) {
    const base = `${env.WORKER_ORIGIN}/${env.CHANNEL}`;
    return {
        /// The MCP endpoint, the resource that clients get tokens for
        resource: `${base}/mcp`,
        /// The issuer of the authorization server
        issuer: base,
        authorize: `${base}/authorize`,
        token: `${base}/token`,
        register: `${base}/register`,
        /// Where the org sends the user back to after the sign-in
        orgRedirect: `${base}/oauth`,
        /// The protected resource metadata of the MCP endpoint (RFC 9728, the path of the resource appended)
        resourceMetadata: `${env.WORKER_ORIGIN}/.well-known/oauth-protected-resource/${env.CHANNEL}/mcp`,
    };
}

export function message(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}
