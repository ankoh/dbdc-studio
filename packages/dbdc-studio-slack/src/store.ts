// What the Worker keeps, in Workers KV and encrypted with the key of TOKEN_SECRET (see crypto.ts). A record is named
// by the Slack workspace and user it belongs to, and by the org and connected app for the connections:
//
//   conn:<team>:<user>:<org>     the refresh token of a viewer at an org, until it fails with invalid_grant
//   dc:<team>:<user>:<org>       the Data Cloud JWT of the last refresh, until shortly before it expires
//   default:<team>:<user>        the org of the last connect, for the slash command
//   login:<nonce>                the PKCE verifier of a login in progress, 10 minutes, read once
//
// <org> is a hash of the origin and the consumer key of the org.

import { sha256Hex, seal, unseal, type Keys } from './crypto.js';
import type { DataCloudToken } from './salesforce.js';

/// The part of Workers KV that the Worker uses
export interface KeyValueStore {
    get(key: string): Promise<string | null>;
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
}

/// The smallest expirationTtl of Workers KV
const MIN_TTL_SECONDS = 60;
/// A Data Cloud JWT is cached until this long before it expires
export const DATA_CLOUD_TOKEN_MARGIN_SECONDS = 5 * 60;
export const LOGIN_TTL_SECONDS = 10 * 60;

export interface Viewer {
    team: string;
    user: string;
}

export interface OrgRef {
    org: string;
    consumerKey: string;
}

export interface Connection extends OrgRef {
    refreshToken: string;
    /// The identity URL of the Salesforce user
    id?: string;
    /// Seconds since the epoch
    connectedAt: number;
}

export interface DefaultOrg extends OrgRef {
    database: string;
    login?: string;
}

export interface PendingLogin extends Viewer, DefaultOrg {
    verifier: string;
    /// The scopes of a diagnosis (`/dbdc-dev scopes …`), which reports instead of connecting
    diagnoseScope?: string;
}

function safe(part: string): string {
    return encodeURIComponent(part);
}

async function orgId(ref: OrgRef): Promise<string> {
    return (await sha256Hex(`${ref.org}\n${ref.consumerKey}`)).slice(0, 32);
}

export class TokenStore {
    constructor(
        private readonly kv: KeyValueStore,
        private readonly keys: Keys,
    ) {}

    private async get<T>(record: string): Promise<T | null> {
        const text = await this.kv.get(record);
        return text === null ? null : unseal<T>(this.keys, record, text);
    }

    private async put(record: string, value: unknown, ttl?: number): Promise<void> {
        const options = ttl === undefined ? undefined : { expirationTtl: Math.max(MIN_TTL_SECONDS, Math.floor(ttl)) };
        await this.kv.put(record, await seal(this.keys, record, value), options);
    }

    private async connectionRecord(viewer: Viewer, ref: OrgRef, kind: 'conn' | 'dc'): Promise<string> {
        return `${kind}:${safe(viewer.team)}:${safe(viewer.user)}:${await orgId(ref)}`;
    }

    async getConnection(viewer: Viewer, ref: OrgRef): Promise<Connection | null> {
        const connection = await this.get<Connection>(await this.connectionRecord(viewer, ref, 'conn'));
        // The record name hashes the org, the record itself must name the same one
        return connection !== null && connection.org === ref.org && connection.consumerKey === ref.consumerKey ? connection : null;
    }

    async putConnection(viewer: Viewer, connection: Connection): Promise<void> {
        await this.put(await this.connectionRecord(viewer, connection, 'conn'), connection);
    }

    async deleteConnection(viewer: Viewer, ref: OrgRef): Promise<void> {
        await this.kv.delete(await this.connectionRecord(viewer, ref, 'conn'));
        await this.kv.delete(await this.connectionRecord(viewer, ref, 'dc'));
    }

    async getDataCloudToken(viewer: Viewer, ref: OrgRef, now: number): Promise<DataCloudToken | null> {
        const token = await this.get<DataCloudToken>(await this.connectionRecord(viewer, ref, 'dc'));
        return token !== null && token.expiresAt - DATA_CLOUD_TOKEN_MARGIN_SECONDS > now ? token : null;
    }

    async putDataCloudToken(viewer: Viewer, ref: OrgRef, token: DataCloudToken, now: number): Promise<void> {
        const ttl = token.expiresAt - DATA_CLOUD_TOKEN_MARGIN_SECONDS - now;
        // Too short to be worth a record: KV keeps every record for at least a minute
        if (ttl < MIN_TTL_SECONDS) return;
        await this.put(await this.connectionRecord(viewer, ref, 'dc'), token, ttl);
    }

    async getDefault(viewer: Viewer): Promise<DefaultOrg | null> {
        return this.get<DefaultOrg>(`default:${safe(viewer.team)}:${safe(viewer.user)}`);
    }

    async putDefault(viewer: Viewer, value: DefaultOrg): Promise<void> {
        await this.put(`default:${safe(viewer.team)}:${safe(viewer.user)}`, value);
    }

    async putLogin(nonce: string, login: PendingLogin): Promise<void> {
        await this.put(`login:${nonce}`, login, LOGIN_TTL_SECONDS);
    }

    /// Read a pending login and remove it. KV is eventually consistent, so a second read in another location may still
    /// find it: the code of Salesforce is single-use and bound to the verifier, which keeps the exchange single-use.
    async takeLogin(nonce: string): Promise<PendingLogin | null> {
        const record = `login:${nonce}`;
        const login = await this.get<PendingLogin>(record);
        if (login !== null) await this.kv.delete(record);
        return login;
    }
}
