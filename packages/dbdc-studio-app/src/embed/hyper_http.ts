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

export class RemoteQueryError extends Error {}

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

async function failure(response: Response): Promise<RemoteQueryError> {
    let detail = '';
    try {
        const text = await response.text();
        try {
            const body = JSON.parse(text) as Record<string, unknown>;
            detail = String(body.message ?? body.error ?? body.errorMessage ?? text);
        } catch {
            detail = text;
        }
    } catch {
        // No body
    }
    if (response.status === 401) return new RemoteQueryError(`The login expired, open the card again (${detail || 'HTTP 401'})`);
    return new RemoteQueryError(detail.length > 0 ? detail.slice(0, 2000) : `HTTP ${response.status}`);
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
    const url = (path: string) => new URL(path, query.hyperUrl).toString();
    const send = async (input: string, init: RequestInit) => {
        try {
            return await fetchFn(input, { headers, ...init, signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
        } catch (error) {
            if (signal?.aborted) throw error;
            throw new RemoteQueryError(
                `Data Cloud could not be reached from ${self.origin}. Its CORS policy must allow this origin. (${String(error)})`,
            );
        }
    };

    const response = await send(url('/api/v3/query'), {
        method: 'POST',
        body: JSON.stringify({
            sql: query.sql,
            settings: { read_after_write_data_consistency: 'on' },
            databases: [{ path: `hyper.cloud:${query.database}`, alias: 'lakehouse' }],
        }),
    });
    if (!response.ok) throw await failure(response);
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
        if (chunks.length === 0) throw new RemoteQueryError('Data Cloud sent no result and no status that the embed can read');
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
            const chunk = await send(url(`${queryPath}/chunk/${next}${omitSchema}`), { method: 'GET' });
            if (!chunk.ok) throw await failure(chunk);
            const body = new Uint8Array(await chunk.arrayBuffer());
            if (body.length > 0) {
                chunks.push(withoutEos(body));
                bytes += body.length;
            }
            next += 1;
        } else {
            const poll = await send(url(`${queryPath}?waitTimeMs=${STATUS_WAIT_MS}`), {
                method: 'GET',
                headers: { ...headers, accept: 'application/json' },
            });
            if (!poll.ok) throw await failure(poll);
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
