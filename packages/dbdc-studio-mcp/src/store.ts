// What the Worker keeps, in Workers KV and encrypted with the key of TOKEN_SECRET (kv.ts of worker-common):
//
//   grant:<grant>        the org of a sign-in and its Salesforce refresh token, 90 days after its last use
//   dc:<grant>           the Data Cloud JWT of the last refresh, until shortly before it expires
//   login:<nonce>        a sign-in at the org in progress: the PKCE verifier and the authorization request of the client
//   code:<hash of code>  an authorization code that the Worker issued to a client, 5 minutes, read once
//
// A grant is what a client such as ChatGPT holds a token for. Its id is random and appears only inside the tokens that
// the Worker signs, never in the clear.

import { sha256Hex, type Keys } from '../../dbdc-studio-worker-common/src/crypto.js';
import { SealedStore, type KeyValueStore } from '../../dbdc-studio-worker-common/src/kv.js';
import type { DataCloudToken } from '../../dbdc-studio-worker-common/src/salesforce.js';

/// A grant expires this long after its last refresh by the client
export const GRANT_TTL_SECONDS = 90 * 24 * 60 * 60;
/// A Data Cloud JWT is cached until this long before it expires
export const DATA_CLOUD_TOKEN_MARGIN_SECONDS = 5 * 60;
export const LOGIN_TTL_SECONDS = 10 * 60;
export const CODE_TTL_SECONDS = 5 * 60;

export interface OrgChoice {
    /// The origin of the org, e.g. https://acme.my.salesforce.com
    org: string;
    /// The consumer key of the connected app of the org
    consumerKey: string;
    /// The Hyper Cloud database that queries run on unless they name another
    database: string;
}

/// What a client asked for at /authorize, checked
export interface AuthorizeRequest {
    clientId: string;
    /// The name of the client to show, its own or the host of its redirect URI
    clientName: string;
    redirectUri: string;
    state?: string;
    /// The PKCE challenge, S256
    challenge: string;
    scope: string;
    /// The resource indicator of the request (RFC 8707), the URL of the MCP endpoint
    resource?: string;
}

export interface Grant extends OrgChoice {
    refreshToken: string;
    /// The identity URL of the Salesforce user
    user?: string;
    clientId: string;
    /// Seconds since the epoch
    createdAt: number;
}

export interface PendingLogin extends OrgChoice {
    request: AuthorizeRequest;
    verifier: string;
}

export interface IssuedCode {
    grant: string;
    clientId: string;
    redirectUri: string;
    challenge: string;
    resource?: string;
    scope: string;
}

export class McpStore {
    private readonly sealed: SealedStore;

    constructor(kv: KeyValueStore, keys: Keys) {
        this.sealed = new SealedStore(kv, keys);
    }

    getGrant(id: string): Promise<Grant | null> {
        return this.sealed.get<Grant>(`grant:${id}`);
    }

    /// Keep a grant, for GRANT_TTL_SECONDS from now
    putGrant(id: string, grant: Grant): Promise<void> {
        return this.sealed.put(`grant:${id}`, grant, GRANT_TTL_SECONDS);
    }

    async deleteGrant(id: string): Promise<void> {
        await this.sealed.delete(`grant:${id}`);
        await this.sealed.delete(`dc:${id}`);
    }

    async getDataCloudToken(id: string, now: number): Promise<DataCloudToken | null> {
        const token = await this.sealed.get<DataCloudToken>(`dc:${id}`);
        return token !== null && token.expiresAt - DATA_CLOUD_TOKEN_MARGIN_SECONDS > now ? token : null;
    }

    async putDataCloudToken(id: string, token: DataCloudToken, now: number): Promise<void> {
        const ttl = token.expiresAt - DATA_CLOUD_TOKEN_MARGIN_SECONDS - now;
        // Too short to be worth a record: KV keeps every record for at least a minute
        if (ttl < 60) return;
        await this.sealed.put(`dc:${id}`, token, ttl);
    }

    putLogin(nonce: string, login: PendingLogin): Promise<void> {
        return this.sealed.put(`login:${nonce}`, login, LOGIN_TTL_SECONDS);
    }

    takeLogin(nonce: string): Promise<PendingLogin | null> {
        return this.sealed.take<PendingLogin>(`login:${nonce}`);
    }

    /// The record of a code is named by its hash: the code itself is the secret of the client
    async putCode(code: string, issued: IssuedCode): Promise<void> {
        await this.sealed.put(`code:${await sha256Hex(code)}`, issued, CODE_TTL_SECONDS);
    }

    /// Read a code once. KV may still return it in another location for a moment: the code is bound to the PKCE
    /// verifier of the client, so a second exchange needs the verifier as well.
    async takeCode(code: string): Promise<IssuedCode | null> {
        return this.sealed.take<IssuedCode>(`code:${await sha256Hex(code)}`);
    }
}
