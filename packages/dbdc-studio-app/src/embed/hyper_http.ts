// A small client of the Hyper V3 HTTP API of Data Cloud for the embed: submit a query, poll its status and fetch its
// chunks, the protocol of the result reader of the DashQL runtime (hyper/result_reader.rs). The chunks are one Arrow IPC
// stream: the first carries the schema, the later ones are fetched without it.

/// The query of a Database.com link
export interface RemoteQuery {
    /// The origin of the Hyper of the Data Cloud tenant
    hyperUrl: string;
    /// The Data Cloud JWT
    token: string;
    /// The Hyper Cloud database, attached as lakehouse like the Database.com connector does
    database: string;
    sql: string;
}

export interface RemoteResult {
    /// The Arrow IPC stream of the result
    bytes: Uint8Array<ArrayBuffer>;
    /// Did the result exceed the bytes the embed reads?
    truncated: boolean;
}

interface QueryStatus {
    queryId?: string;
    completionStatus?: string;
    chunkCount?: number | string | null;
}

const ARROW_STREAM = 'application/vnd.apache.arrow.stream';
const STATUS_HEADER = 'x-hyperdb-status';
const STATUS_WAIT_MS = 10_000;
/// The embed reads at most this much of a result
export const MAX_RESULT_BYTES = 64 * 1024 * 1024;
/// The end-of-stream marker of Arrow IPC: continuation and a length of 0
const EOS = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]);

/// What the embed can tell about a failed request: what it sent and everything of the answer that the browser lets it
/// read. Never the token.
export interface RemoteQueryErrorDetails {
    /// The request, e.g. POST /api/v3/query
    request: string;
    /// The status and its text, absent if no response arrived
    status?: string;
    /// The response headers that the server exposes to the embed (Access-Control-Expose-Headers)
    headers?: [string, string][];
    /// The response body, formatted if it is JSON, cut at 8 kB
    body?: string;
    /// What the embed sent besides the SQL
    sent: [string, string][];
}

export class RemoteQueryError extends Error {
    constructor(
        message: string,
        readonly details?: RemoteQueryErrorDetails,
    ) {
        super(message);
    }
}

const MAX_ERROR_BODY = 8 * 1024;

/// The audience of a Data Cloud JWT: its tenant, without checking the signature
export function readAudience(jwt: string): string {
    const part = jwt.split('.')[1] ?? '';
    try {
        const text = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
        const payload = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, c => c.charCodeAt(0)))) as Record<string, unknown>;
        return typeof payload.audienceTenantId === 'string' ? payload.audienceTenantId : '';
    } catch {
        return '';
    }
}

function readStatus(text: string | null): QueryStatus | null {
    if (!text) return null;
    try {
        return JSON.parse(text) as QueryStatus;
    } catch {
        return null;
    }
}

function chunkCount(status: QueryStatus): number {
    const n = Number(status.chunkCount ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function isCompleted(status: QueryStatus): boolean {
    return status.completionStatus === 'RESULTS_PRODUCED' || status.completionStatus === 'FINISHED';
}

/// The message of an error body: the first of the usual fields that is text, at any depth of `error`
function errorMessage(body: unknown): string | null {
    if (typeof body === 'string') return body;
    if (typeof body !== 'object' || body === null) return null;
    if (Array.isArray(body)) return body.length > 0 ? errorMessage(body[0]) : null;
    const record = body as Record<string, unknown>;
    for (const key of ['message', 'errorMessage', 'error_description', 'detail', 'error', 'errorCode', 'code']) {
        const found = errorMessage(record[key]);
        if (found !== null && found.length > 0) return found;
    }
    return null;
}

async function failure(response: Response, request: string, sent: [string, string][]): Promise<RemoteQueryError> {
    let text = '';
    try {
        text = await response.text();
    } catch {
        // No body
    }
    let body = text;
    let message: string | null;
    try {
        const json = JSON.parse(text) as unknown;
        body = JSON.stringify(json, null, 2);
        message = errorMessage(json);
    } catch {
        message = text.trim().length > 0 ? text.trim().split('\n')[0] : null;
    }
    const headers: [string, string][] = [];
    response.headers.forEach((value, key) => headers.push([key, value]));
    const status = `${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
    const details: RemoteQueryErrorDetails = {
        request,
        status,
        headers,
        body: body.length > MAX_ERROR_BODY ? `${body.slice(0, MAX_ERROR_BODY)}…` : body,
        sent,
    };
    const summary = message === null ? `Data Cloud answered HTTP ${status} without a message` : `HTTP ${response.status}: ${message.slice(0, 500)}`;
    if (response.status === 401) return new RemoteQueryError(`The login expired, open the card again. ${summary}`, details);
    return new RemoteQueryError(summary, details);
}

/// A chunk without the end-of-stream marker that it may end with
function withoutEos(chunk: Uint8Array): Uint8Array {
    const n = chunk.length;
    if (n >= EOS.length && EOS.every((b, i) => chunk[n - EOS.length + i] === b)) return chunk.subarray(0, n - EOS.length);
    return chunk;
}

/// Run a query and read its result as one Arrow IPC stream
export async function runRemoteQuery(query: RemoteQuery, signal?: AbortSignal, fetchFn: typeof fetch = fetch): Promise<RemoteResult> {
    const headers = {
        authorization: `Bearer ${query.token}`,
        audience: readAudience(query.token),
        accept: ARROW_STREAM,
        'content-type': 'application/json',
    };
    const settings = { read_after_write_data_consistency: 'on' };
    const databases = [{ path: `hyper.cloud:${query.database}`, alias: 'lakehouse' }];
    const sent: [string, string][] = [
        ['Data Cloud', new URL(query.hyperUrl).host],
        ['audience', headers.audience === '' ? '(empty: the token has no audienceTenantId)' : headers.audience],
        ['databases', JSON.stringify(databases)],
        ['settings', JSON.stringify(settings)],
        ['origin', self.origin],
    ];
    const url = (path: string) => new URL(path, query.hyperUrl).toString();
    /// Send a request, and fail with what the embed can read of the answer
    const send = async (path: string, init: RequestInit) => {
        const request = `${init.method ?? 'GET'} ${path}`;
        let response: Response;
        try {
            response = await fetchFn(url(path), { headers, ...init, signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        } catch (error) {
            if (signal?.aborted) throw error;
            // A network error and a refused CORS check look the same to a page
            throw new RemoteQueryError(
                `Data Cloud could not be reached from ${self.origin}: a network error, or its CORS policy doesn't allow this origin.`,
                { request, body: String(error), sent },
            );
        }
        if (!response.ok) throw await failure(response, request, sent);
        return response;
    };

    const response = await send('/api/v3/query', {
        method: 'POST',
        body: JSON.stringify({ sql: query.sql, settings, databases }),
    });
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const first = new Uint8Array(await response.arrayBuffer());
    if (first.length > 0) {
        chunks.push(withoutEos(first));
        bytes += first.length;
    }
    let status = readStatus(response.headers.get(STATUS_HEADER));
    // A server that doesn't expose the status header to the embed: the first chunk is all it can read
    if (status === null || !status.queryId) {
        if (chunks.length === 0) {
            const headers: [string, string][] = [];
            response.headers.forEach((value, key) => headers.push([key, value]));
            throw new RemoteQueryError('Data Cloud sent no result and no status that the embed can read', {
                request: 'POST /api/v3/query',
                status: String(response.status),
                headers,
                sent,
            });
        }
        return { bytes: join(chunks), truncated: false };
    }
    const queryPath = `/api/v3/query/${encodeURIComponent(status.queryId)}`;
    let next = chunks.length;
    let truncated = false;
    while (!(isCompleted(status) && next >= chunkCount(status))) {
        if (next < chunkCount(status)) {
            if (bytes >= MAX_RESULT_BYTES) {
                truncated = true;
                break;
            }
            // The schema came with the first chunk
            const omitSchema = chunks.length > 0 ? '?omitSchema=true' : '';
            const chunk = await send(`${queryPath}/chunk/${next}${omitSchema}`, { method: 'GET' });
            const body = new Uint8Array(await chunk.arrayBuffer());
            if (body.length > 0) {
                chunks.push(withoutEos(body));
                bytes += body.length;
            }
            next += 1;
        } else {
            const poll = await send(`${queryPath}?waitTimeMs=${STATUS_WAIT_MS}`, {
                method: 'GET',
                headers: { ...headers, accept: 'application/json' },
            });
            status = (await poll.json()) as QueryStatus;
        }
    }
    if (chunks.length === 0) throw new RemoteQueryError('The query returned no result');
    return { bytes: join(chunks), truncated };
}

function join(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
    const total = chunks.reduce((n, c) => n + c.length, 0) + EOS.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    out.set(EOS, offset);
    return out;
}
