// The requests of the Worker to the org: the authorization code flow with PKCE, the refresh of the core token and its
// exchange for the Data Cloud JWT, the steps of docs/design/oauth_salesforce.md of DashQL. The core token never leaves
// the Worker, the embed gets the Data Cloud JWT only.

import { readOrigin } from './origin.js';

export type Fetch = typeof fetch;

export class SalesforceError extends Error {
    constructor(
        message: string,
        /// The refresh token is no longer valid, the viewer has to connect again
        readonly needsLogin = false,
    ) {
        super(message);
    }
}

export interface CoreTokens {
    accessToken: string;
    /// The refresh token, absent in the response of a refresh unless the connected app rotates it
    refreshToken?: string;
    /// The origin of the org's API
    instanceUrl: string;
    /// The identity URL of the user, e.g. https://login.salesforce.com/id/<org id>/<user id>
    id?: string;
    /// The scopes of the token, space-separated, as the org reports them
    scope?: string;
}

export interface DataCloudToken {
    /// The Data Cloud JWT
    token: string;
    /// The origin of the Hyper of the Data Cloud tenant
    hyperUrl: string;
    /// Seconds since the epoch
    expiresAt: number;
}

export function authorizationUrl(params: {
    org: string;
    consumerKey: string;
    redirectUri: string;
    challenge: string;
    state: string;
    login?: string;
    /// The scopes to ask for, space-separated; all scopes of the connected app if not set
    scope?: string;
}): string {
    const url = new URL('/services/oauth2/authorize', params.org);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', params.consumerKey);
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('code_challenge', params.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', params.state);
    if (params.login !== undefined) url.searchParams.set('login_hint', params.login);
    if (params.scope !== undefined) url.searchParams.set('scope', params.scope);
    return url.toString();
}

async function postForm(fetchFn: Fetch, url: string, form: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
    const response = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams(form).toString(),
    });
    let body: Record<string, unknown> = {};
    try {
        body = (await response.json()) as Record<string, unknown>;
    } catch {
        // Not JSON, the status says what happened
    }
    return { status: response.status, body };
}

function oauthError(body: Record<string, unknown>, status: number): string {
    const error = typeof body.error === 'string' ? body.error : `HTTP ${status}`;
    const description = typeof body.error_description === 'string' ? `: ${body.error_description}` : '';
    return `${error}${description}`;
}

function readCoreTokens(body: Record<string, unknown>, hostSuffixes: string[]): CoreTokens {
    const accessToken = body.access_token;
    const instanceUrl = readOrigin(typeof body.instance_url === 'string' ? body.instance_url : null, hostSuffixes);
    if (typeof accessToken !== 'string' || accessToken.length === 0) throw new SalesforceError('the token response has no access_token');
    if (instanceUrl === null) throw new SalesforceError('the token response has no instance_url on an allowed host');
    return {
        accessToken,
        refreshToken: typeof body.refresh_token === 'string' && body.refresh_token.length > 0 ? body.refresh_token : undefined,
        instanceUrl,
        id: typeof body.id === 'string' ? body.id : undefined,
        scope: typeof body.scope === 'string' ? body.scope : undefined,
    };
}

/// Exchange the code of the redirect for the core tokens
export async function exchangeCode(
    fetchFn: Fetch,
    params: { org: string; consumerKey: string; redirectUri: string; code: string; verifier: string },
    hostSuffixes: string[],
): Promise<CoreTokens> {
    const { status, body } = await postForm(fetchFn, `${params.org}/services/oauth2/token`, {
        grant_type: 'authorization_code',
        code: params.code,
        client_id: params.consumerKey,
        redirect_uri: params.redirectUri,
        code_verifier: params.verifier,
    });
    if (status !== 200) throw new SalesforceError(`token exchange failed: ${oauthError(body, status)}`);
    return readCoreTokens(body, hostSuffixes);
}

/// A new core access token from the refresh token. invalid_grant means that the refresh token was revoked or expired.
export async function refreshCoreToken(
    fetchFn: Fetch,
    params: { org: string; consumerKey: string; refreshToken: string },
    hostSuffixes: string[],
): Promise<CoreTokens> {
    const { status, body } = await postForm(fetchFn, `${params.org}/services/oauth2/token`, {
        grant_type: 'refresh_token',
        client_id: params.consumerKey,
        refresh_token: params.refreshToken,
    });
    if (status !== 200) {
        throw new SalesforceError(`token refresh failed: ${oauthError(body, status)}`, body.error === 'invalid_grant');
    }
    return readCoreTokens(body, hostSuffixes);
}

/// The format of a core access token. /services/a360/token rejects JWT-based core tokens ("Issue JSON Web Token
/// (JWT)-based access tokens for named users" of the connected app), opaque ones look like 00D…!….
export function tokenFormat(token: string): 'JWT' | 'opaque' {
    const header = token.split('.').length === 3 ? decodeJwtPart(token.split('.')[0]) : null;
    return header !== null && typeof header.alg === 'string' ? 'JWT' : 'opaque';
}

function decodeJwtPart(part: string): Record<string, unknown> | null {
    try {
        const text = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
        const value = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, c => c.charCodeAt(0)))) as unknown;
        return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/// What a diagnosis may show of a core token: its scopes and format, never the token
export function describeCoreToken(core: CoreTokens): string {
    return `scopes: ${core.scope ?? '(not reported)'}, format: ${tokenFormat(core.accessToken)}`;
}

/// The payload of a JWT, without checking its signature: Data Cloud checks it
export function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
    const parts = jwt.split('.');
    if (parts.length !== 3) return null;
    try {
        const text = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((parts[1].length + 3) % 4));
        const bytes = Uint8Array.from(text, c => c.charCodeAt(0));
        return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

/// Exchange a core access token for the Data Cloud JWT at /services/a360/token
export async function exchangeDataCloudToken(
    fetchFn: Fetch,
    core: CoreTokens,
    hostSuffixes: string[],
    now: number,
): Promise<DataCloudToken> {
    const { status, body } = await postForm(fetchFn, `${core.instanceUrl}/services/a360/token`, {
        grant_type: 'urn:salesforce:grant-type:external:cdp',
        subject_token: core.accessToken,
        subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    });
    if (status !== 200) {
        // The exchange takes over the scopes of the core token, name them: a scope that Data Cloud doesn't allow fails it
        throw new SalesforceError(`Data Cloud token exchange failed: ${oauthError(body, status)} (Salesforce token ${describeCoreToken(core)})`);
    }
    const token = body.access_token;
    if (typeof token !== 'string' || decodeJwtPayload(token) === null) {
        throw new SalesforceError('the Data Cloud token exchange returned no JWT');
    }
    const hyperUrl = readOrigin(typeof body.instance_url === 'string' ? body.instance_url : null, hostSuffixes);
    if (hyperUrl === null) {
        throw new SalesforceError(
            'the Data Cloud token exchange returned no instance_url on an allowed host. Open Data Cloud Setup in the org once.',
        );
    }
    const payloadExp = decodeJwtPayload(token)?.exp;
    const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : Number(body.expires_in);
    const expiresAt =
        typeof payloadExp === 'number' ? payloadExp : Number.isFinite(expiresIn) && expiresIn > 0 ? now + expiresIn : now + 15 * 60;
    return { token, hyperUrl, expiresAt };
}
