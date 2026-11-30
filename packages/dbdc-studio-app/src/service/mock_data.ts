// The fake data of the service pages. Every page is a mock of what the Database.com service would provide, the data is
// deterministic: a seeded generator and a fixed "now", so that every load and every test shows the same numbers.

/// The time that the mock data is relative to
export const MOCK_NOW = Date.UTC(2026, 10, 30, 9, 30);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/// A generator of pseudo-random numbers in [0, 1), mulberry32
export function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const pick = <T,>(random: () => number, values: readonly T[]): T => values[Math.floor(random() * values.length)];
export const between = (random: () => number, min: number, max: number) => min + random() * (max - min);

// ---------------------------------------------------------------------------------------------------------------------
// Formatting

export function formatCount(value: number): string {
    if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
    if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
    if (value >= 1e4) return `${(value / 1e3).toFixed(1)}K`;
    return Math.round(value).toLocaleString('en-US');
}

export function formatBytes(value: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDuration(ms: number): string {
    if (ms < 1000) return `${Math.round(ms)} ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
    if (ms < HOUR) return `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`;
    return `${Math.floor(ms / HOUR)} h ${Math.round((ms % HOUR) / 60_000)} m`;
}

/// A time relative to MOCK_NOW, e.g. "4 min ago"
export function formatAgo(time: number): string {
    const delta = MOCK_NOW - time;
    if (delta < 60_000) return 'just now';
    if (delta < HOUR) return `${Math.round(delta / 60_000)} min ago`;
    if (delta < DAY) return `${Math.round(delta / HOUR)} h ago`;
    return `${Math.round(delta / DAY)} d ago`;
}

export function formatTime(time: number): string {
    return new Date(time).toISOString().slice(11, 19);
}

export function formatDate(time: number): string {
    return new Date(time).toISOString().slice(0, 10);
}

export function formatDateTime(time: number): string {
    return `${formatDate(time)} ${formatTime(time).slice(0, 5)}`;
}


// ---------------------------------------------------------------------------------------------------------------------
// Users and roles

export const USERS = [
    { name: 'Ada Brooks', email: 'ada.brooks@example.com', role: 'ACCOUNTADMIN' },
    { name: 'Malik Osei', email: 'malik.osei@example.com', role: 'ENGINEER' },
    { name: 'Lena Vogt', email: 'lena.vogt@example.com', role: 'ANALYST' },
    { name: 'Priya Raman', email: 'priya.raman@example.com', role: 'ANALYST' },
    { name: 'Tomás Rey', email: 'tomas.rey@example.com', role: 'ENGINEER' },
    { name: 'Sofia Lind', email: 'sofia.lind@example.com', role: 'SECURITYADMIN' },
    { name: 'svc_ingest', email: 'service account', role: 'LOADER' },
    { name: 'svc_bi', email: 'service account', role: 'REPORTING' },
] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Ingestion

export type IngestionSourceKind = 'File upload' | 'Amazon S3' | 'Google Cloud Storage' | 'Azure Blob' | 'Kafka' | 'Salesforce CRM';
export type PipelineStatus = 'healthy' | 'lagging' | 'failed' | 'paused';

export interface IngestionRun {
    id: number;
    startedAt: number;
    durationMs: number;
    rows: number;
    files: number;
    status: 'succeeded' | 'failed' | 'partial';
}

export interface IngestionFile {
    path: string;
    bytes: number;
    rows: number;
    status: 'loaded' | 'failed' | 'skipped';
    error: string | null;
}

export interface IngestionError {
    file: string;
    row: number;
    column: string;
    message: string;
    value: string;
}

export interface IngestionPipeline {
    id: string;
    name: string;
    source: IngestionSourceKind;
    sourceDetail: string;
    format: string;
    target: string;
    mode: 'continuous' | 'scheduled';
    schedule: string;
    status: PipelineStatus;
    lastLoadAt: number;
    rows24h: number;
    bytes24h: number;
    errors24h: number;
    runs: IngestionRun[];
    files: IngestionFile[];
    errors: IngestionError[];
    mapping: { source: string; target: string; type: string }[];
}

function ingestionRuns(seed: number, intervalHours: number, failureRate: number, rowsPerRun: number): IngestionRun[] {
    const random = seededRandom(seed);
    return Array.from({ length: 48 }, (_, i) => {
        const failed = random() < failureRate;
        const partial = !failed && random() < failureRate;
        return {
            id: 10_000 + seed * 100 + i,
            startedAt: MOCK_NOW - (48 - i) * intervalHours * HOUR,
            durationMs: between(random, 20_000, 240_000) * (failed ? 0.4 : 1),
            rows: failed ? 0 : Math.round(rowsPerRun * between(random, 0.6, 1.4)),
            files: Math.round(between(random, 1, 30)),
            status: failed ? 'failed' as const : partial ? 'partial' as const : 'succeeded' as const,
        };
    });
}

function ingestionFiles(seed: number, prefix: string, extension: string): IngestionFile[] {
    const random = seededRandom(seed);
    return Array.from({ length: 12 }, (_, i) => {
        const roll = random();
        const status = roll < 0.08 ? 'failed' as const : roll < 0.14 ? 'skipped' as const : 'loaded' as const;
        const bytes = Math.round(between(random, 2e6, 4e8));
        return {
            path: `${prefix}/2026/11/30/part-${String(i).padStart(5, '0')}.${extension}`,
            bytes,
            rows: status === 'loaded' ? Math.round(bytes / between(random, 80, 160)) : 0,
            status,
            error: status === 'failed' ? 'Column total: cannot parse "12,40" as NUMERIC' : status === 'skipped' ? 'Already loaded (same checksum)' : null,
        };
    });
}

const ORDER_ERRORS: IngestionError[] = [
    { file: 'part-00003.parquet', row: 1841, column: 'total', message: 'cannot parse as NUMERIC(18,2)', value: '12,40' },
    { file: 'part-00003.parquet', row: 1907, column: 'total', message: 'cannot parse as NUMERIC(18,2)', value: '7,99' },
    { file: 'part-00008.parquet', row: 12, column: 'ordered_at', message: 'timestamp out of range', value: '0000-00-00 00:00' },
    { file: 'part-00008.parquet', row: 344, column: 'currency', message: 'value too long for CHAR(3)', value: 'EURO' },
];

export const PIPELINES: IngestionPipeline[] = [
    {
        id: 'orders_s3', name: 'orders_s3', source: 'Amazon S3', sourceDetail: 's3://acme-exports/orders/', format: 'Parquet',
        target: 'lakehouse.sales.orders', mode: 'continuous', schedule: 'On new files', status: 'healthy',
        lastLoadAt: MOCK_NOW - 4 * 60_000, rows24h: 4_812_330, bytes24h: 3.1e9, errors24h: 4,
        runs: ingestionRuns(1, 0.5, 0.03, 100_000), files: ingestionFiles(1, 's3://acme-exports/orders', 'parquet'), errors: ORDER_ERRORS,
        mapping: [
            { source: 'order_id', target: 'order_id', type: 'BIGINT' },
            { source: 'customer', target: 'customer_id', type: 'BIGINT' },
            { source: 'ts', target: 'ordered_at', type: 'TIMESTAMP' },
            { source: 'status', target: 'status', type: 'TEXT' },
            { source: 'amount', target: 'total', type: 'NUMERIC(18,2)' },
            { source: 'currency', target: 'currency', type: 'CHAR(3)' },
        ],
    },
    {
        id: 'clickstream_kafka', name: 'clickstream_kafka', source: 'Kafka', sourceDetail: 'broker-1.acme.internal:9092 · web.events', format: 'JSON',
        target: 'lakehouse.events.clickstream', mode: 'continuous', schedule: 'Streaming', status: 'lagging',
        lastLoadAt: MOCK_NOW - 38 * 60_000, rows24h: 91_220_004, bytes24h: 4.8e10, errors24h: 0,
        runs: ingestionRuns(2, 0.5, 0.0, 1_900_000), files: [], errors: [],
        mapping: [
            { source: 'id', target: 'event_id', type: 'UUID' },
            { source: 'session', target: 'session_id', type: 'UUID' },
            { source: 'time', target: 'event_time', type: 'TIMESTAMP' },
            { source: 'page', target: 'page', type: 'TEXT' },
            { source: '$', target: 'payload', type: 'JSON' },
        ],
    },
    {
        id: 'salesforce_crm', name: 'salesforce_crm', source: 'Salesforce CRM', sourceDetail: 'acme.my.salesforce.com · Account, Opportunity', format: 'API',
        target: 'lakehouse.crm.*', mode: 'scheduled', schedule: 'Every hour', status: 'healthy',
        lastLoadAt: MOCK_NOW - 27 * 60_000, rows24h: 18_402, bytes24h: 2.2e7, errors24h: 0,
        runs: ingestionRuns(3, 1, 0.02, 800), files: [], errors: [],
        mapping: [
            { source: 'Account.Id', target: 'accounts.account_id', type: 'TEXT' },
            { source: 'Account.Name', target: 'accounts.name', type: 'TEXT' },
            { source: 'Opportunity.Id', target: 'opportunities.opportunity_id', type: 'TEXT' },
            { source: 'Opportunity.StageName', target: 'opportunities.stage', type: 'TEXT' },
            { source: 'Opportunity.Amount', target: 'opportunities.amount', type: 'NUMERIC(18,2)' },
        ],
    },
    {
        id: 'erp_upload', name: 'erp_upload', source: 'File upload', sourceDetail: 'Uploaded by Ada Brooks', format: 'CSV',
        target: 'finance.ledger.journal_entries', mode: 'scheduled', schedule: 'Manual', status: 'failed',
        lastLoadAt: MOCK_NOW - 26 * HOUR, rows24h: 0, bytes24h: 0, errors24h: 1,
        runs: ingestionRuns(4, 24, 0.15, 60_000), files: ingestionFiles(4, 'uploads/erp', 'csv'),
        errors: [{ file: 'journal_2026_11.csv', row: 1, column: '—', message: 'header does not match the target table: unknown column "Debit EUR"', value: 'Debit EUR' }],
        mapping: [
            { source: 'Entry', target: 'entry_id', type: 'BIGINT' },
            { source: 'Booked', target: 'booked_at', type: 'DATE' },
            { source: 'Account', target: 'account', type: 'TEXT' },
            { source: 'Debit', target: 'debit', type: 'NUMERIC(18,2)' },
            { source: 'Credit', target: 'credit', type: 'NUMERIC(18,2)' },
        ],
    },
    {
        id: 'marketing_gcs', name: 'marketing_gcs', source: 'Google Cloud Storage', sourceDetail: 'gs://acme-marketing/spend/', format: 'CSV',
        target: 'lakehouse.sales.marketing_spend', mode: 'scheduled', schedule: 'Daily 02:00 UTC', status: 'paused',
        lastLoadAt: MOCK_NOW - 9 * DAY, rows24h: 0, bytes24h: 0, errors24h: 0,
        runs: ingestionRuns(5, 24, 0.05, 4_000), files: ingestionFiles(5, 'gs://acme-marketing/spend', 'csv'), errors: [],
        mapping: [
            { source: 'date', target: 'day', type: 'DATE' },
            { source: 'campaign', target: 'campaign', type: 'TEXT' },
            { source: 'spend', target: 'spend', type: 'NUMERIC(18,2)' },
        ],
    },
];

// ---------------------------------------------------------------------------------------------------------------------
// Apps, windows and instance seconds
//
// Database.com is serverless: a query costs the seconds of the instances that ran it, its instance seconds. A user has
// a limit of instance seconds per window of five hours. The window starts with the first query after the last one
// ended, like the limits of Claude. A query that the edge answers costs instance seconds as well, they are free and
// don't count toward the window, so the usage of a window can go past its limit with them.

/// The user who is signed in, History and Usage show the queries and the windows of this user
export const CURRENT_USER = USERS[0];

/// An app that queries Database.com for the user, e.g. through a driver, a connector or an integration
export interface ClientApp {
    id: string;
    name: string;
    /// How the app connects, e.g. its driver
    client: string;
}

export const APPS: ClientApp[] = [
    { id: 'slack_1', name: 'Slack App 1', client: 'Slack app, the bot in #revenue' },
    { id: 'slack_2', name: 'Slack App 2', client: 'Slack app, the bot in #ops' },
    { id: 'tableau', name: 'Tableau', client: 'Tableau Desktop 2026.3 · JDBC driver 4.1' },
    { id: 'studio', name: 'Database.com Studio', client: 'This app' },
    { id: 'custom_1', name: 'Custom App 1', client: 'dbcom-connector 2.4 for Python' },
    { id: 'custom_2', name: 'Custom App 2', client: 'JDBC driver 4.1 · nightly job' },
];

export function appOf(id: string): ClientApp {
    return APPS.find(app => app.id === id) ?? APPS[0];
}

/// How likely the edge answers a query of an app: the lookups of the bots and refreshed dashboards often, the batch
/// job never
const EDGE_SHARE: Record<string, number> = { slack_1: 0.75, slack_2: 0.6, tableau: 0.45, studio: 0.15, custom_1: 0.1, custom_2: 0 };
/// How often the user queries through an app
const APP_WEIGHTS: [string, number][] = [['slack_1', 3], ['slack_2', 2], ['tableau', 4], ['studio', 5], ['custom_1', 3], ['custom_2', 1]];

export const WINDOW_HOURS = 5;
const WINDOW_MS = WINDOW_HOURS * HOUR;
/// The instance seconds that the queries of a window may use, the ones at the edge don't count
export const WINDOW_LIMIT = 36_000;

export interface UsageWindow {
    start: number;
    end: number;
    /// The instance seconds that count toward the limit
    counted: number;
    /// The free instance seconds at the edge
    edge: number;
    queries: number;
}

/// Instance seconds, e.g. "0.4 s", "812 s", "21,480 s"
export function formatInstanceSeconds(value: number): string {
    if (value === 0) return '0 s';
    if (value < 10) return `${value.toFixed(1)} s`;
    return `${Math.round(value).toLocaleString('en-US')} s`;
}

/// Instance seconds for an axis, e.g. "36K"
export function formatInstanceSecondsShort(value: number): string {
    if (value >= 1e6) return `${Math.round(value / 1e5) / 10}M`;
    return value >= 1000 ? `${Math.round(value / 100) / 10}K` : `${Math.round(value)}`;
}

/// How busy the user is in an hour of a day: the working hours, some evenings, the nightly job of Custom App 2, a little
/// on weekends
function hourActivity(time: number): number {
    const date = new Date(time);
    const hour = date.getUTCHours();
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    if (weekend) return hour >= 10 && hour < 16 ? 0.2 : 0;
    if (hour >= 8 && hour < 18) return 1;
    if (hour >= 18 && hour < 22) return 0.35;
    if (hour >= 2 && hour < 3) return 0.4;
    return 0;
}

/// The windows of the last 30 days, oldest first. They follow each other, a window starts where the last one ended;
/// a window without queries is idle. The last one is open: it started this morning and hasn't ended.
export const USAGE_WINDOWS: UsageWindow[] = (() => {
    const random = seededRandom(5);
    const today = MOCK_NOW - (MOCK_NOW % DAY);
    const openStart = today + 7.75 * HOUR;
    const count = Math.ceil((30 * DAY) / WINDOW_MS);
    // The busiest window of the week, it reached its limit
    const atLimit = openStart - 15 * WINDOW_MS;
    const windows: UsageWindow[] = [];
    for (let i = count; i >= 0; --i) {
        const start = openStart - i * WINDOW_MS;
        const activity = Array.from({ length: WINDOW_HOURS }, (_, h) => hourActivity(start + h * HOUR)).reduce((a, b) => a + b, 0) / WINDOW_HOURS;
        const open = i === 0;
        const counted = open ? 0.6 * WINDOW_LIMIT
            : start === atLimit ? WINDOW_LIMIT
                : Math.min(0.97, activity * between(random, 0.5, 1)) * WINDOW_LIMIT;
        // The edge answers the dashboards and the bots, sometimes more than the limit
        const edge = open ? 0.26 * WINDOW_LIMIT
            : WINDOW_LIMIT * activity * between(random, 0.15, 0.8) * (random() < 0.12 ? 2.2 : 1);
        windows.push({ start, end: start + WINDOW_MS, counted, edge, queries: 0 });
    }
    return windows;
})();

/// The open window, null when the last one ended
export const CURRENT_WINDOW: UsageWindow | null = (() => {
    const last = USAGE_WINDOWS[USAGE_WINDOWS.length - 1];
    return last != null && last.end > MOCK_NOW ? last : null;
})();

// ---------------------------------------------------------------------------------------------------------------------
// Query history

export type QueryStatus = 'succeeded' | 'failed' | 'running' | 'queued';
export type StatementType = 'SELECT' | 'INSERT' | 'MERGE' | 'CREATE' | 'COPY' | 'DELETE';

export interface HistoryQuery {
    id: string;
    status: QueryStatus;
    startedAt: number;
    queuedMs: number;
    compileMs: number;
    executeMs: number;
    /// The app that sent the query, an id of APPS
    app: string;
    statementType: StatementType;
    rows: number;
    bytesScanned: number;
    bytesSpilled: number;
    /// The instances that ran the query and their seconds
    instances: number;
    instanceSeconds: number;
    /// Did the edge answer the query? Its instance seconds are free then.
    edge: boolean;
    /// The start of the window that the query counts toward
    windowStart: number;
    sql: string;
    error: string | null;
}

const QUERY_TEMPLATES: { type: StatementType; sql: string; apps: string[] }[] = [
    { type: 'SELECT', apps: ['studio', 'tableau', 'slack_2', 'slack_1'], sql: 'SELECT region, sum(revenue) AS revenue\nFROM lakehouse.sales.daily_revenue\nWHERE day >= current_date - 30\nGROUP BY region\nORDER BY revenue DESC' },
    { type: 'SELECT', apps: ['studio', 'tableau', 'custom_1'], sql: 'SELECT a.name, count(*) AS opportunities, sum(o.amount) AS pipeline\nFROM lakehouse.crm.opportunities o\nJOIN lakehouse.crm.accounts a USING (account_id)\nWHERE o.stage NOT IN (\'won\', \'lost\')\nGROUP BY a.name' },
    { type: 'SELECT', apps: ['studio', 'custom_1', 'tableau'], sql: 'SELECT page, count(DISTINCT session_id) AS sessions\nFROM lakehouse.events.clickstream\nWHERE event_time > now() - interval \'1 day\'\nGROUP BY page\nORDER BY sessions DESC\nLIMIT 50' },
    { type: 'SELECT', apps: ['slack_1', 'slack_2'], sql: 'SELECT revenue, target, revenue / target AS attainment\nFROM lakehouse.sales.quarter_to_date\nWHERE region = \'EMEA\'' },
    { type: 'SELECT', apps: ['slack_2', 'studio'], sql: 'SELECT * FROM finance.ledger.journal_entries WHERE booked_at = \'2026-11-28\'' },
    { type: 'INSERT', apps: ['custom_2', 'custom_1'], sql: 'INSERT INTO lakehouse.sales.orders\nSELECT * FROM staging.orders_batch' },
    { type: 'MERGE', apps: ['custom_2'], sql: 'MERGE INTO lakehouse.crm.accounts t\nUSING staging.accounts s ON t.account_id = s.account_id\nWHEN MATCHED THEN UPDATE SET name = s.name, region = s.region\nWHEN NOT MATCHED THEN INSERT VALUES (s.*)' },
    { type: 'CREATE', apps: ['custom_2', 'studio', 'custom_1'], sql: 'CREATE OR REPLACE TABLE scratch.top_customers AS\nSELECT customer_id, sum(total) AS spend\nFROM lakehouse.sales.orders\nGROUP BY customer_id\nORDER BY spend DESC\nLIMIT 1000' },
    { type: 'COPY', apps: ['custom_1', 'studio'], sql: 'COPY INTO lakehouse.sales.orders\nFROM \'s3://acme-exports/orders/2026/11/30/\'\n(FORMAT parquet)' },
    { type: 'DELETE', apps: ['custom_2', 'studio'], sql: 'DELETE FROM lakehouse.events.clickstream\nWHERE event_time < now() - interval \'400 days\'' },
];

const QUERY_ERRORS = [
    'Division by zero (line 3, column 18)',
    'Column "revenu" does not exist, did you mean "revenue"? (line 1, column 16)',
    'Statement reached its timeout of 15 minutes and was canceled',
    'Insufficient privileges to operate on schema LEDGER',
];

function pickWeighted(random: () => number, weights: [string, number][]): string {
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    let r = random() * total;
    for (const [value, weight] of weights) {
        r -= weight;
        if (r < 0) return value;
    }
    return weights[weights.length - 1][0];
}

/// The queries of the user in the windows of the last 7 days, newest first. The instance seconds of the queries of a
/// window add up to the counted and the edge seconds of the window.
export const HISTORY: HistoryQuery[] = (() => {
    const random = seededRandom(77);
    const queries: HistoryQuery[] = [];
    let serial = 0;
    for (const window of USAGE_WINDOWS) {
        if (window.start < MOCK_NOW - 7 * DAY) continue;
        // An idle window has no queries
        if (window.counted + window.edge === 0) continue;
        const until = Math.min(window.end, MOCK_NOW);
        const busy = (window.counted + window.edge) / WINDOW_LIMIT;
        const count = Math.max(2, Math.round(((until - window.start) / WINDOW_MS) * Math.min(1.5, busy) * between(random, 14, 26)));
        // The times of the queries in the hours of the window in which the user is active
        const hours = Array.from({ length: WINDOW_HOURS }, (_, h) => window.start + h * HOUR).filter(hour => hour < until && hourActivity(hour) > 0);
        const times = Array.from({ length: count }, () => pick(random, hours.length > 0 ? hours : [window.start]) + random() * HOUR)
            .map(time => Math.min(time, until - 1000)).sort((a, b) => a - b);
        const drafts = times.map(time => {
            const app = pickWeighted(random, APP_WEIGHTS);
            const templates = QUERY_TEMPLATES.filter(template => template.apps.includes(app));
            const template = pick(random, templates.length > 0 ? templates : QUERY_TEMPLATES);
            const edge = template.type === 'SELECT' && random() < EDGE_SHARE[app];
            // A weight of the instance seconds of the query, log-normal: many small ones, a few large ones
            const weight = Math.exp(between(random, 0, edge ? 3 : 6));
            return { time, app, template, edge, weight };
        });
        // A window has queries at the edge and counted ones, the seconds of a kind spread over its queries by weight
        if (window.edge === 0) drafts.forEach(draft => { draft.edge = false; });
        else if (!drafts.some(draft => draft.edge)) drafts[drafts.length - 1].edge = true;
        if (window.counted === 0) drafts.forEach(draft => { draft.edge = true; });
        else if (drafts.every(draft => draft.edge)) drafts[0].edge = false;
        const sum = (edge: boolean) => drafts.filter(draft => draft.edge === edge).reduce((total, draft) => total + draft.weight, 0);
        const countedWeight = sum(false);
        const edgeWeight = sum(true);
        window.queries = drafts.length;
        for (const draft of drafts) {
            const instanceSeconds = draft.edge ? window.edge * draft.weight / edgeWeight : window.counted * draft.weight / countedWeight;
            // Enough instances for the query to end within two minutes, at most 64
            const instances = Math.min(64, 2 ** Math.max(0, Math.ceil(Math.log2(instanceSeconds / 120))));
            const newest = draft.time === times[times.length - 1] && until === MOCK_NOW;
            const status: QueryStatus = newest ? 'running' : random() < 0.06 ? 'failed' : 'succeeded';
            const bytesScanned = draft.template.type === 'SELECT' ? Math.exp(between(random, Math.log(1e5), Math.log(8e11))) : between(random, 1e6, 5e9);
            serial += 1;
            queries.push({
                id: `01b${(0x3c2a9 + serial * 7919).toString(16)}-0000-${(4011 + serial).toString(16)}`,
                status,
                startedAt: draft.time,
                queuedMs: !draft.edge && random() < 0.15 ? between(random, 100, 8_000) : 0,
                compileMs: draft.edge ? between(random, 1, 20) : between(random, 5, 600),
                executeMs: (instanceSeconds / instances) * 1000,
                app: draft.app,
                statementType: draft.template.type,
                rows: status === 'failed' ? 0 : Math.round(between(random, 1, draft.edge ? 500 : 2e6)),
                bytesScanned,
                bytesSpilled: !draft.edge && random() < 0.1 ? bytesScanned * between(random, 0.05, 0.4) : 0,
                instances,
                instanceSeconds,
                edge: draft.edge,
                windowStart: window.start,
                sql: draft.template.sql,
                error: status === 'failed' ? pick(random, QUERY_ERRORS) : null,
            });
        }
    }
    return queries.sort((a, b) => b.startedAt - a.startedAt);
})();

// ---------------------------------------------------------------------------------------------------------------------
// Usage

export interface UsageDay {
    day: number;
    counted: number;
    edge: number;
}

/// The instance seconds of the last 30 days per day, a window counts on the day that it started
export const USAGE_DAYS: UsageDay[] = (() => {
    const today = MOCK_NOW - (MOCK_NOW % DAY);
    return Array.from({ length: 30 }, (_, i) => {
        const day = today - (29 - i) * DAY;
        const windows = USAGE_WINDOWS.filter(window => window.start >= day && window.start < day + DAY);
        return {
            day,
            counted: windows.reduce((sum, window) => sum + window.counted, 0),
            edge: windows.reduce((sum, window) => sum + window.edge, 0),
        };
    });
})();

// ---------------------------------------------------------------------------------------------------------------------
// Account usage: the instance seconds of every user of the account

export interface UserUsage {
    name: string;
    email: string;
    /// The open window of the user, null without a query in the last 5 hours
    open: { start: number; end: number; counted: number; edge: number } | null;
    /// The last 30 days, as USAGE_DAYS
    days: UsageDay[];
    /// Windows at the limit in the last 7 days
    atLimit7d: number;
    /// The apps of the user and their share of the counted seconds
    apps: [string, number][];
}

/// How much a user queries compared with the signed-in one, and how much of it the edge answers
const USER_FACTORS: Record<string, [number, number]> = {
    'Ada Brooks': [1, 1],
    'Malik Osei': [1.35, 0.4],
    'Lena Vogt': [0.8, 1.3],
    'Priya Raman': [0.45, 1.1],
    'Tomás Rey': [0, 0],
    'Sofia Lind': [0.25, 0.6],
    svc_ingest: [1.9, 0],
    svc_bi: [1.1, 3.2],
};

export const ACCOUNT_USAGE: UserUsage[] = USERS.map((user, i) => {
    const random = seededRandom(900 + i);
    const [counted, edge] = USER_FACTORS[user.name] ?? [0.5, 0.5];
    const own = user.name === CURRENT_USER.name;
    const days = own ? USAGE_DAYS : USAGE_DAYS.map(day => ({
        day: day.day,
        counted: Math.min(4.8 * WINDOW_LIMIT, day.counted * counted * between(random, 0.6, 1.4)),
        edge: day.edge * edge * between(random, 0.6, 1.4),
    }));
    // The open window: the user's own is the one of Usage, svc_ingest is at the limit, some users have none
    const start = MOCK_NOW - Math.floor(between(random, 0, 19)) * 15 * 60_000;
    const open = own
        ? (CURRENT_WINDOW == null ? null : { start: CURRENT_WINDOW.start, end: CURRENT_WINDOW.end, counted: CURRENT_WINDOW.counted, edge: CURRENT_WINDOW.edge })
        : counted === 0 || user.name === 'Sofia Lind'
            ? null
            : {
                start,
                end: start + WINDOW_MS,
                counted: user.name === 'svc_ingest' ? WINDOW_LIMIT : Math.min(0.97, counted * between(random, 0.25, 0.7)) * WINDOW_LIMIT,
                edge: edge * between(random, 0.1, 0.5) * WINDOW_LIMIT,
            };
    const ownAtLimit = USAGE_WINDOWS.filter(window => window.start >= MOCK_NOW - 7 * DAY && window.counted >= WINDOW_LIMIT).length;
    const apps: [string, number][] = user.name === 'svc_ingest' ? [['custom_2', 1]]
        : user.name === 'svc_bi' ? [['tableau', 1]]
            : APP_WEIGHTS.map(([app, weight]) => [app, weight * between(random, 0.3, 1.7)] as [string, number]);
    const appTotal = apps.reduce((sum, [, weight]) => sum + weight, 0);
    return {
        name: user.name,
        email: user.email,
        open,
        days,
        atLimit7d: own ? ownAtLimit : user.name === 'svc_ingest' ? 9 : Math.round(counted * between(random, 0, 2.2)),
        apps: apps.map(([app, weight]) => [app, weight / appTotal] as [string, number]),
    };
});

// ---------------------------------------------------------------------------------------------------------------------
// Admin

export interface AdminUser {
    name: string;
    email: string;
    defaultRole: string;
    roles: string[];
    mfa: boolean;
    lastLoginAt: number | null;
    state: 'active' | 'locked' | 'invited';
}

export const ADMIN_USERS: AdminUser[] = USERS.map((user, i) => ({
    name: user.name,
    email: user.email,
    defaultRole: user.role,
    roles: [user.role, ...(user.role === 'ACCOUNTADMIN' ? ['SECURITYADMIN', 'SYSADMIN'] : user.role === 'ENGINEER' ? ['LOADER'] : [])],
    mfa: !user.name.startsWith('svc_') && i !== 3,
    lastLoginAt: i === 4 ? null : MOCK_NOW - (i * 7 + 1) * HOUR,
    state: i === 4 ? 'invited' as const : i === 3 ? 'locked' as const : 'active' as const,
}));

export interface AdminRole {
    name: string;
    description: string;
    grants: { object: string; privilege: string }[];
}

export const ADMIN_ROLES: AdminRole[] = [
    { name: 'ACCOUNTADMIN', description: 'Everything in the account', grants: [{ object: 'ACCOUNT', privilege: 'OWNERSHIP' }] },
    { name: 'SECURITYADMIN', description: 'Users and roles', grants: [{ object: 'ACCOUNT', privilege: 'MANAGE GRANTS' }, { object: 'ACCOUNT', privilege: 'CREATE USER' }] },
    { name: 'SYSADMIN', description: 'Databases and usage limits', grants: [{ object: 'ACCOUNT', privilege: 'CREATE DATABASE' }, { object: 'ACCOUNT', privilege: 'MANAGE USAGE LIMITS' }] },
    { name: 'ENGINEER', description: 'Builds the pipelines and the models', grants: [{ object: 'lakehouse', privilege: 'ALL' }, { object: 'scratch', privilege: 'CREATE TABLE' }] },
    { name: 'LOADER', description: 'The ingestion pipelines', grants: [{ object: 'lakehouse.sales', privilege: 'INSERT' }, { object: 'lakehouse.events', privilege: 'INSERT' }, { object: 'staging', privilege: 'ALL' }] },
    { name: 'ANALYST', description: 'Reads the shared data', grants: [{ object: 'lakehouse', privilege: 'SELECT' }, { object: 'finance.reporting', privilege: 'SELECT' }] },
    { name: 'REPORTING', description: 'The dashboards in Tableau', grants: [{ object: 'lakehouse.sales', privilege: 'SELECT' }, { object: 'lakehouse.sales.daily_revenue', privilege: 'SELECT' }] },
];

export const ACCOUNT = {
    name: 'acme-analytics',
    region: 'eu-central-1 (Frankfurt)',
    edition: 'Enterprise',
    timezone: 'Europe/Berlin',
    retentionDays: 30,
};
