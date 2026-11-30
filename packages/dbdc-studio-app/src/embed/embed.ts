// The embed of a query link, the side panel of a Slack Work Object, see docs/design/slack.md.
//
//   /embed?org=<origin>&key=<consumer key>&db=<database>&sql=<base64url>[&title=…]#hyper=<origin>&token=<jwt>
//
// The query string names the query, the fragment carries the Data Cloud JWT of the viewer that the Slack app put into
// the preview URL. The fragment never reaches a server and is removed from the URL at once. The embed sends the query
// to the Hyper of Data Cloud, loads the Arrow result into the embedded Hyper and shows it from there: sorting runs in
// the viewer's client, without another round trip.
//
// No React: the embed starts fast in a narrow panel. Every value is rendered as text. Both workers start from blob:
// URLs and keep nothing, so the embed also runs in a sandbox without an origin.

import * as arrow from 'apache-arrow';
import { prepareHyperArrowInsert } from '@akohn/dashql/platform/hyperdb/hyperdb_arrow_insert';
import { HyperDB, type HyperDBConnection } from 'hyperdb-wasm';

import { RemoteQueryError, runRemoteQuery, type RemoteQueryErrorDetails } from './hyper_http.js';

import engineUrl from '@dbdc-studio/hyperdb-wasm-js?url';
import workerUrl from '@dbdc-studio/hyperdb-wasm-worker?url';
import wasmUrl from '@dbdc-studio/hyperdb-wasm?url';

import '@akohn/dashql-react/fonts/fonts.css';
import './embed.css';

/// The rows that the table shows
const PAGE_ROWS = 1000;
const RESULT_PATH = '/mnt/external/result.arrows';

export interface EmbedState {
    phase: 'missing' | 'unauthorized' | 'running' | 'loading' | 'done' | 'failed';
    rowCount?: number;
    columns?: string[];
    error?: string;
    errorDetails?: RemoteQueryErrorDetails;
}

declare global {
    var __DBDC_EMBED__: EmbedState | undefined;
}

interface LinkParams {
    org: string;
    database: string;
    sql: string;
    title: string;
}

interface Credentials {
    hyperUrl: string;
    token: string;
}

function decodeSql(value: string | null): string | null {
    if (value === null || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    try {
        const text = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4));
        return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(text, c => c.charCodeAt(0)));
    } catch {
        return null;
    }
}

function httpsOrigin(value: string | null): string | null {
    if (value === null) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.username === '' && url.password === '' ? url.origin : null;
    } catch {
        return null;
    }
}

function readLink(search: URLSearchParams): LinkParams | null {
    const org = httpsOrigin(search.get('org'));
    const sql = decodeSql(search.get('sql'));
    if (org === null || sql === null || sql.trim() === '') return null;
    const database = search.get('db') ?? 'default';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(database)) return null;
    const firstLine = sql.split('\n').map(l => l.trim()).find(l => l.length > 0 && !l.startsWith('--')) ?? 'Query';
    return { org, database, sql, title: (search.get('title') ?? '').trim() || firstLine };
}

/// Read the fragment and remove it from the URL, so the token stays out of the history
function takeFragment(): URLSearchParams {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (location.hash !== '') {
        try {
            history.replaceState(null, '', location.pathname + location.search);
        } catch {
            // A sandbox may refuse it, the frame keeps its URL
        }
    }
    return fragment;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function formatValue(value: unknown): string {
    if (value === null || value === undefined) return 'NULL';
    if (typeof value === 'bigint') return value.toString();
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Uint8Array) {
        const hex = Array.from(value.subarray(0, 32), b => b.toString(16).padStart(2, '0')).join('');
        return `\\x${hex}${value.length > 32 ? '…' : ''}`;
    }
    if (typeof value === 'object') {
        try {
            return JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
        } catch {
            return String(value);
        }
    }
    return String(value);
}

class EmbedView {
    readonly root: HTMLElement;
    readonly status = el('div', 'status');
    readonly body = el('div', 'body');
    readonly footer = el('footer', 'footer');

    constructor(root: HTMLElement, link: LinkParams | null) {
        this.root = root;
        const header = el('header', 'header');
        header.append(el('h1', 'title', link?.title ?? 'Database.com query'));
        if (link !== null) {
            header.append(el('div', 'meta', `${new URL(link.org).hostname} · ${link.database}`));
            const details = el('details', 'sql');
            details.append(el('summary', undefined, 'SQL'), el('pre', undefined, link.sql));
            header.append(details);
        }
        root.replaceChildren(header, this.status, this.body, this.footer);
    }

    setStatus(text: string, kind: 'info' | 'error' = 'info') {
        this.status.textContent = text;
        this.status.dataset.kind = kind;
        this.status.hidden = text === '';
    }

    /// The details of a failed request below the error: what was sent, the status, the readable headers and the body
    showErrorDetails(details: RemoteQueryErrorDetails, stage: string) {
        const rows: [string, string][] = [['stage', stage], ['request', details.request]];
        if (details.status !== undefined) rows.push(['status', details.status]);
        rows.push(...details.sent);
        for (const [name, value] of details.headers ?? []) rows.push([`header ${name}`, value]);
        const box = el('details', 'error_details');
        box.open = true;
        box.append(el('summary', undefined, 'Details'));
        const table = el('table', 'error_table');
        for (const [key, value] of rows) {
            const tr = table.insertRow();
            tr.append(el('th', undefined, key));
            tr.insertCell().textContent = value;
        }
        box.append(table);
        if (details.body !== undefined && details.body !== '') {
            box.append(el('div', 'error_label', 'Response body'), el('pre', 'error_body', details.body));
        } else if (details.status !== undefined) {
            box.append(el('div', 'error_label', 'The response has no body.'));
        }
        if (details.status !== undefined && (details.headers ?? []).length <= 1) {
            box.append(el('div', 'error_label', 'Data Cloud exposes no other headers to the page (Access-Control-Expose-Headers).'));
        }
        this.body.replaceChildren(box);
    }

    showTable(table: arrow.Table, sort: { column: number; descending: boolean } | null, onSort: (column: number) => void) {
        const view = el('table', 'result');
        const head = view.createTHead().insertRow();
        table.schema.fields.forEach((field, i) => {
            const th = el('th');
            const button = el('button', 'sort', field.name);
            button.type = 'button';
            if (sort?.column === i) button.dataset.sort = sort.descending ? 'desc' : 'asc';
            button.addEventListener('click', () => onSort(i));
            th.append(button);
            head.append(th);
        });
        const tbody = view.createTBody();
        const columns = table.schema.fields.map((_f, i) => table.getChildAt(i));
        for (let r = 0; r < table.numRows; ++r) {
            const tr = tbody.insertRow();
            for (const column of columns) {
                const value = column?.get(r);
                const td = tr.insertCell();
                td.textContent = formatValue(value);
                if (value === null || value === undefined) td.dataset.null = '';
                if (typeof value === 'number' || typeof value === 'bigint') td.dataset.number = '';
            }
        }
        const wrap = el('div', 'table_wrap');
        wrap.append(view);
        this.body.replaceChildren(wrap);
    }
}

/// The result in the embedded Hyper: a mounted Arrow stream that every query scans
class LocalResult {
    private constructor(
        private readonly engine: HyperDB,
        private readonly connection: HyperDBConnection,
        private readonly source: string,
        readonly rowCount: number,
    ) {}

    static async load(bytes: Uint8Array<ArrayBuffer>): Promise<LocalResult> {
        // Hyper reads only some Arrow types, prepareHyperArrowInsert converts the others and names the columns
        const insert = prepareHyperArrowInsert(arrow.tableFromIPC(bytes));
        const ipc = arrow.tableToIPC(insert.table, 'stream') as Uint8Array<ArrayBuffer>;
        const engine = await HyperDB.create({
            worker: 'blob',
            storage: 'memory',
            workerUrl: new URL(workerUrl, import.meta.url),
            engineUrl: new URL(engineUrl, import.meta.url),
            wasmUrl: new URL(wasmUrl, import.meta.url),
        });
        await engine.mount(new File([ipc], 'result.arrows'), { path: RESULT_PATH });
        const connection = await engine.connect();
        const source = `external('${RESULT_PATH}', format => 'arrowstream', columns => descriptor(${insert.columns}))`;
        const count = await connection.query(`select count(*) as n from ${source}`);
        const n = Number((count.get(0) as { n?: unknown } | null)?.n ?? 0);
        return new LocalResult(engine, connection, source, n);
    }

    async page(sort: { column: number; descending: boolean } | null): Promise<arrow.Table> {
        const order = sort === null ? '' : ` order by ${sort.column + 1} ${sort.descending ? 'desc' : 'asc'} nulls last`;
        return await this.connection.query(`select * from ${this.source}${order} limit ${PAGE_ROWS}`);
    }

    async close() {
        await this.connection.close();
        await this.engine.terminate();
    }
}

function publish(state: EmbedState) {
    globalThis.__DBDC_EMBED__ = state;
}

async function main() {
    const root = document.getElementById('root')!;
    const fragment = takeFragment();
    const link = readLink(new URLSearchParams(location.search));
    const view = new EmbedView(root, link);
    if (link === null) {
        view.setStatus('This link names no valid query.', 'error');
        publish({ phase: 'missing' });
        return;
    }
    const error = fragment.get('error');
    if (error !== null) {
        view.setStatus(error, 'error');
        publish({ phase: 'failed', error });
        return;
    }
    const credentials: Credentials | null = (() => {
        const hyperUrl = httpsOrigin(fragment.get('hyper'));
        const token = fragment.get('token');
        return hyperUrl !== null && token !== null && token.length > 0 ? { hyperUrl, token } : null;
    })();
    if (credentials === null) {
        view.setStatus('Open this query from its card in Slack: the side panel runs it with your Database.com login.');
        publish({ phase: 'unauthorized' });
        return;
    }
    if (globalThis.crossOriginIsolated !== true) {
        view.setStatus('This client cannot run the embedded Hyper, open the card in Chrome, Edge or the Slack desktop app.', 'error');
        publish({ phase: 'failed', error: 'not cross-origin isolated' });
        return;
    }
    let stage = 'starting';
    try {
        stage = 'running the query on Database.com';
        view.setStatus('Running on Database.com…');
        publish({ phase: 'running' });
        const started = performance.now();
        const remote = await runRemoteQuery({ ...credentials, database: link.database, sql: link.sql });
        const remoteMs = performance.now() - started;
        stage = 'loading the result into the embedded Hyper';
        view.setStatus('Loading the result into Hyper…');
        publish({ phase: 'loading' });
        const result = await LocalResult.load(remote.bytes);
        addEventListener('pagehide', () => void result.close());

        let sort: { column: number; descending: boolean } | null = null;
        const render = async () => {
            const table = await result.page(sort);
            view.showTable(table, sort, column => {
                sort = sort?.column === column ? { column, descending: !sort.descending } : { column, descending: false };
                render().catch(e => view.setStatus(String(e), 'error'));
            });
            const shown = Math.min(result.rowCount, PAGE_ROWS);
            const parts = [
                result.rowCount > PAGE_ROWS ? `${shown.toLocaleString()} of ${result.rowCount.toLocaleString()} rows` : `${result.rowCount.toLocaleString()} rows`,
                `${Math.round(remoteMs)} ms on Database.com`,
            ];
            if (remote.truncated) parts.push('result cut at 64 MB');
            view.footer.textContent = parts.join(' · ');
            publish({ phase: 'done', rowCount: result.rowCount, columns: table.schema.fields.map(f => f.name) });
        };
        await render();
        view.setStatus('');
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        view.setStatus(message, 'error');
        const details = e instanceof RemoteQueryError ? e.details : undefined;
        if (details !== undefined) view.showErrorDetails(details, stage);
        publish({ phase: 'failed', error: message, errorDetails: details });
    }
}

void main();
