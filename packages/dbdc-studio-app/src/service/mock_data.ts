// The fake data of the service pages. Every page is a mock of what the Database.com service would provide, the data is
// deterministic: a seeded generator and a fixed "now", so that every load and every test shows the same numbers.

/// The time that the mock data is relative to
export const MOCK_NOW = Date.UTC(2026, 10, 30, 9, 30);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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

const pick = <T,>(random: () => number, values: readonly T[]): T => values[Math.floor(random() * values.length)];
const between = (random: () => number, min: number, max: number) => min + random() * (max - min);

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

export function formatCredits(value: number): string {
    return value >= 100 || Number.isInteger(value) ? Math.round(value).toLocaleString('en-US') : value.toFixed(value < 1 ? 2 : 1);
}

// ---------------------------------------------------------------------------------------------------------------------
// Users, roles, compute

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

export type ComputeSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | '2XL' | '4XL';
export type ComputeState = 'running' | 'suspended' | 'resizing';

export interface ComputePool {
    name: string;
    size: ComputeSize;
    state: ComputeState;
    running: number;
    queued: number;
    clusters: { min: number; max: number; current: number };
    autoSuspendMinutes: number;
    autoResume: boolean;
    creditsPerHour: number;
    statementTimeoutMinutes: number;
    monitor: string;
    /// Running and queued queries of the last 24 hours, one sample per half hour
    load: { running: number[]; queued: number[] };
}

const CREDITS_PER_HOUR: Record<ComputeSize, number> = { XS: 1, S: 2, M: 4, L: 8, XL: 16, '2XL': 32, '4XL': 128 };

function computeLoad(seed: number, scale: number, queueShare: number): ComputePool['load'] {
    const random = seededRandom(seed);
    const running: number[] = [];
    const queued: number[] = [];
    for (let i = 0; i < 48; ++i) {
        // Busy during the working hours of the account, quiet at night
        const hour = (i / 2 + 9.5) % 24;
        const daytime = Math.max(0, Math.sin(((hour - 6) / 14) * Math.PI));
        const base = scale * (0.15 + 0.85 * daytime) * between(random, 0.7, 1.2);
        running.push(Math.round(base));
        queued.push(Math.round(Math.max(0, base - scale * 0.75) * queueShare * between(random, 0.5, 2)));
    }
    return { running, queued };
}

export const COMPUTE_POOLS: ComputePool[] = [
    {
        name: 'ANALYTICS_WH', size: 'L', state: 'running', running: 14, queued: 3,
        clusters: { min: 1, max: 4, current: 2 }, autoSuspendMinutes: 5, autoResume: true,
        creditsPerHour: CREDITS_PER_HOUR.L * 2, statementTimeoutMinutes: 60, monitor: 'MONTHLY_BUDGET',
        load: computeLoad(11, 16, 1.4),
    },
    {
        name: 'BI_DASHBOARDS', size: 'M', state: 'running', running: 6, queued: 0,
        clusters: { min: 1, max: 2, current: 1 }, autoSuspendMinutes: 10, autoResume: true,
        creditsPerHour: CREDITS_PER_HOUR.M, statementTimeoutMinutes: 15, monitor: 'MONTHLY_BUDGET',
        load: computeLoad(12, 8, 0.6),
    },
    {
        name: 'INGEST_WH', size: 'S', state: 'running', running: 3, queued: 0,
        clusters: { min: 1, max: 1, current: 1 }, autoSuspendMinutes: 1, autoResume: true,
        creditsPerHour: CREDITS_PER_HOUR.S, statementTimeoutMinutes: 120, monitor: 'INGEST_CAP',
        load: computeLoad(13, 4, 0.3),
    },
    {
        name: 'DATA_SCIENCE', size: 'XL', state: 'resizing', running: 2, queued: 1,
        clusters: { min: 1, max: 1, current: 1 }, autoSuspendMinutes: 15, autoResume: true,
        creditsPerHour: CREDITS_PER_HOUR.XL, statementTimeoutMinutes: 240, monitor: 'MONTHLY_BUDGET',
        load: computeLoad(14, 5, 1),
    },
    {
        name: 'ADHOC_XS', size: 'XS', state: 'suspended', running: 0, queued: 0,
        clusters: { min: 1, max: 1, current: 0 }, autoSuspendMinutes: 1, autoResume: true,
        creditsPerHour: CREDITS_PER_HOUR.XS, statementTimeoutMinutes: 10, monitor: 'NONE',
        load: computeLoad(15, 2, 0),
    },
];

// ---------------------------------------------------------------------------------------------------------------------
// Catalog

export type ObjectKind = 'table' | 'view' | 'materialized view';

export interface CatalogColumn {
    name: string;
    type: string;
    nullable: boolean;
    comment: string;
}

export interface CatalogObject {
    name: string;
    kind: ObjectKind;
    rows: number;
    bytes: number;
    owner: string;
    changedAt: number;
    comment: string;
    columns: CatalogColumn[];
    grants: { role: string; privilege: string }[];
    /// Where the data comes from and who reads it
    lineage: { upstream: string[]; readers: string[] };
}

export interface CatalogSchema {
    name: string;
    objects: CatalogObject[];
}

export interface CatalogDatabase {
    name: string;
    comment: string;
    schemas: CatalogSchema[];
}

const col = (name: string, type: string, nullable = false, comment = ''): CatalogColumn => ({ name, type, nullable, comment });

function catalogObject(seed: number, name: string, kind: ObjectKind, columns: CatalogColumn[], comment: string, upstream: string[] = [], readers: string[] = []): CatalogObject {
    const random = seededRandom(seed);
    const rows = kind === 'view' ? 0 : Math.round(between(random, 1e4, 5e8));
    return {
        name,
        kind,
        rows,
        bytes: kind === 'view' ? 0 : rows * Math.round(between(random, 40, 220)),
        owner: pick(random, ['ENGINEER', 'LOADER', 'ANALYST']),
        changedAt: MOCK_NOW - Math.round(between(random, 0.1, 400)) * HOUR,
        comment,
        columns,
        grants: [
            { role: 'ANALYST', privilege: 'SELECT' },
            { role: 'REPORTING', privilege: 'SELECT' },
            ...(kind === 'table' ? [{ role: 'LOADER', privilege: 'INSERT' }] : []),
        ],
        lineage: { upstream, readers },
    };
}

export const CATALOG: CatalogDatabase[] = [
    {
        name: 'LAKEHOUSE',
        comment: 'The shared data of the company',
        schemas: [
            {
                name: 'SALES',
                objects: [
                    catalogObject(21, 'ORDERS', 'table', [
                        col('ORDER_ID', 'BIGINT', false, 'Primary key'),
                        col('CUSTOMER_ID', 'BIGINT'),
                        col('ORDERED_AT', 'TIMESTAMP'),
                        col('STATUS', 'TEXT'),
                        col('TOTAL', 'NUMERIC(18,2)'),
                        col('CURRENCY', 'CHAR(3)'),
                        col('CHANNEL', 'TEXT', true),
                    ], 'One row per order of the web shop and the stores', ['Ingestion: orders_s3'], ['Workbook: Revenue by region', 'BI_DASHBOARDS']),
                    catalogObject(22, 'ORDER_ITEMS', 'table', [
                        col('ORDER_ID', 'BIGINT'),
                        col('LINE', 'INTEGER'),
                        col('SKU', 'TEXT'),
                        col('QUANTITY', 'INTEGER'),
                        col('PRICE', 'NUMERIC(18,2)'),
                    ], 'The items of the orders', ['Ingestion: orders_s3'], ['Workbook: Basket analysis']),
                    catalogObject(23, 'DAILY_REVENUE', 'materialized view', [
                        col('DAY', 'DATE'),
                        col('REGION', 'TEXT'),
                        col('REVENUE', 'NUMERIC(18,2)'),
                        col('ORDERS', 'BIGINT'),
                    ], 'Revenue per day and region, refreshed hourly', ['LAKEHOUSE.SALES.ORDERS'], ['BI_DASHBOARDS']),
                    catalogObject(24, 'OPEN_ORDERS', 'view', [
                        col('ORDER_ID', 'BIGINT'),
                        col('CUSTOMER_ID', 'BIGINT'),
                        col('AGE_DAYS', 'INTEGER'),
                    ], 'Orders that are not shipped yet', ['LAKEHOUSE.SALES.ORDERS'], ['Workbook: Fulfillment']),
                ],
            },
            {
                name: 'CRM',
                objects: [
                    catalogObject(31, 'ACCOUNTS', 'table', [
                        col('ACCOUNT_ID', 'TEXT', false, 'Salesforce id'),
                        col('NAME', 'TEXT'),
                        col('INDUSTRY', 'TEXT', true),
                        col('REGION', 'TEXT'),
                        col('CREATED_AT', 'TIMESTAMP'),
                    ], 'Accounts synced from Salesforce CRM', ['Ingestion: salesforce_crm'], ['Workbook: Pipeline review']),
                    catalogObject(32, 'OPPORTUNITIES', 'table', [
                        col('OPPORTUNITY_ID', 'TEXT'),
                        col('ACCOUNT_ID', 'TEXT'),
                        col('STAGE', 'TEXT'),
                        col('AMOUNT', 'NUMERIC(18,2)', true),
                        col('CLOSE_DATE', 'DATE', true),
                    ], 'Opportunities synced from Salesforce CRM', ['Ingestion: salesforce_crm'], ['Workbook: Pipeline review', 'BI_DASHBOARDS']),
                ],
            },
            {
                name: 'EVENTS',
                objects: [
                    catalogObject(41, 'CLICKSTREAM', 'table', [
                        col('EVENT_ID', 'UUID'),
                        col('SESSION_ID', 'UUID'),
                        col('EVENT_TIME', 'TIMESTAMP'),
                        col('PAGE', 'TEXT'),
                        col('PAYLOAD', 'JSON', true),
                    ], 'Raw events of the web shop, streamed from Kafka', ['Ingestion: clickstream_kafka'], ['DATA_SCIENCE']),
                ],
            },
        ],
    },
    {
        name: 'FINANCE',
        comment: 'Restricted to the finance team',
        schemas: [
            {
                name: 'LEDGER',
                objects: [
                    catalogObject(51, 'JOURNAL_ENTRIES', 'table', [
                        col('ENTRY_ID', 'BIGINT'),
                        col('BOOKED_AT', 'DATE'),
                        col('ACCOUNT', 'TEXT'),
                        col('DEBIT', 'NUMERIC(18,2)'),
                        col('CREDIT', 'NUMERIC(18,2)'),
                    ], 'Monthly export of the ERP', ['Ingestion: erp_upload'], ['Workbook: Close checklist']),
                ],
            },
        ],
    },
];

/// The preview rows of a catalog object, generated from its column types
export function previewRows(object: CatalogObject, count = 20): string[][] {
    const random = seededRandom(object.name.length * 97 + object.columns.length);
    return Array.from({ length: count }, (_, row) => object.columns.map(column => {
        const type = column.type;
        if (column.nullable && random() < 0.1) return 'NULL';
        if (type.startsWith('BIGINT') || type.startsWith('INTEGER')) return String(1000 + row * 7 + Math.floor(random() * 5));
        if (type.startsWith('NUMERIC')) return between(random, 5, 900).toFixed(2);
        if (type === 'TIMESTAMP') return formatDateTime(MOCK_NOW - Math.floor(random() * 30 * DAY));
        if (type === 'DATE') return formatDate(MOCK_NOW - Math.floor(random() * 90 * DAY));
        if (type === 'UUID') return `${Math.floor(random() * 0xffffffff).toString(16).padStart(8, '0')}-…`;
        if (type === 'CHAR(3)') return pick(random, ['EUR', 'USD', 'GBP']);
        if (type === 'JSON') return '{"ref":"…"}';
        if (column.name === 'STATUS' || column.name === 'STAGE') return pick(random, ['open', 'shipped', 'closed', 'won', 'lost']);
        if (column.name === 'REGION') return pick(random, ['EMEA', 'AMER', 'APAC']);
        return pick(random, ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']);
    }));
}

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
    compute: string;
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
            error: status === 'failed' ? 'Column TOTAL: cannot parse "12,40" as NUMERIC' : status === 'skipped' ? 'Already loaded (same checksum)' : null,
        };
    });
}

const ORDER_ERRORS: IngestionError[] = [
    { file: 'part-00003.parquet', row: 1841, column: 'TOTAL', message: 'cannot parse as NUMERIC(18,2)', value: '12,40' },
    { file: 'part-00003.parquet', row: 1907, column: 'TOTAL', message: 'cannot parse as NUMERIC(18,2)', value: '7,99' },
    { file: 'part-00008.parquet', row: 12, column: 'ORDERED_AT', message: 'timestamp out of range', value: '0000-00-00 00:00' },
    { file: 'part-00008.parquet', row: 344, column: 'CURRENCY', message: 'value too long for CHAR(3)', value: 'EURO' },
];

export const PIPELINES: IngestionPipeline[] = [
    {
        id: 'orders_s3', name: 'orders_s3', source: 'Amazon S3', sourceDetail: 's3://acme-exports/orders/', format: 'Parquet',
        target: 'LAKEHOUSE.SALES.ORDERS', mode: 'continuous', schedule: 'On new files', status: 'healthy',
        lastLoadAt: MOCK_NOW - 4 * 60_000, rows24h: 4_812_330, bytes24h: 3.1e9, errors24h: 4, compute: 'INGEST_WH',
        runs: ingestionRuns(1, 0.5, 0.03, 100_000), files: ingestionFiles(1, 's3://acme-exports/orders', 'parquet'), errors: ORDER_ERRORS,
        mapping: [
            { source: 'order_id', target: 'ORDER_ID', type: 'BIGINT' },
            { source: 'customer', target: 'CUSTOMER_ID', type: 'BIGINT' },
            { source: 'ts', target: 'ORDERED_AT', type: 'TIMESTAMP' },
            { source: 'status', target: 'STATUS', type: 'TEXT' },
            { source: 'amount', target: 'TOTAL', type: 'NUMERIC(18,2)' },
            { source: 'currency', target: 'CURRENCY', type: 'CHAR(3)' },
        ],
    },
    {
        id: 'clickstream_kafka', name: 'clickstream_kafka', source: 'Kafka', sourceDetail: 'broker-1.acme.internal:9092 · web.events', format: 'JSON',
        target: 'LAKEHOUSE.EVENTS.CLICKSTREAM', mode: 'continuous', schedule: 'Streaming', status: 'lagging',
        lastLoadAt: MOCK_NOW - 38 * 60_000, rows24h: 91_220_004, bytes24h: 4.8e10, errors24h: 0, compute: 'INGEST_WH',
        runs: ingestionRuns(2, 0.5, 0.0, 1_900_000), files: [], errors: [],
        mapping: [
            { source: 'id', target: 'EVENT_ID', type: 'UUID' },
            { source: 'session', target: 'SESSION_ID', type: 'UUID' },
            { source: 'time', target: 'EVENT_TIME', type: 'TIMESTAMP' },
            { source: 'page', target: 'PAGE', type: 'TEXT' },
            { source: '$', target: 'PAYLOAD', type: 'JSON' },
        ],
    },
    {
        id: 'salesforce_crm', name: 'salesforce_crm', source: 'Salesforce CRM', sourceDetail: 'acme.my.salesforce.com · Account, Opportunity', format: 'API',
        target: 'LAKEHOUSE.CRM.*', mode: 'scheduled', schedule: 'Every hour', status: 'healthy',
        lastLoadAt: MOCK_NOW - 27 * 60_000, rows24h: 18_402, bytes24h: 2.2e7, errors24h: 0, compute: 'INGEST_WH',
        runs: ingestionRuns(3, 1, 0.02, 800), files: [], errors: [],
        mapping: [
            { source: 'Account.Id', target: 'ACCOUNTS.ACCOUNT_ID', type: 'TEXT' },
            { source: 'Account.Name', target: 'ACCOUNTS.NAME', type: 'TEXT' },
            { source: 'Opportunity.Id', target: 'OPPORTUNITIES.OPPORTUNITY_ID', type: 'TEXT' },
            { source: 'Opportunity.StageName', target: 'OPPORTUNITIES.STAGE', type: 'TEXT' },
            { source: 'Opportunity.Amount', target: 'OPPORTUNITIES.AMOUNT', type: 'NUMERIC(18,2)' },
        ],
    },
    {
        id: 'erp_upload', name: 'erp_upload', source: 'File upload', sourceDetail: 'Uploaded by Ada Brooks', format: 'CSV',
        target: 'FINANCE.LEDGER.JOURNAL_ENTRIES', mode: 'scheduled', schedule: 'Manual', status: 'failed',
        lastLoadAt: MOCK_NOW - 26 * HOUR, rows24h: 0, bytes24h: 0, errors24h: 1, compute: 'INGEST_WH',
        runs: ingestionRuns(4, 24, 0.15, 60_000), files: ingestionFiles(4, 'uploads/erp', 'csv'),
        errors: [{ file: 'journal_2026_11.csv', row: 1, column: '—', message: 'header does not match the target table: unknown column "Debit EUR"', value: 'Debit EUR' }],
        mapping: [
            { source: 'Entry', target: 'ENTRY_ID', type: 'BIGINT' },
            { source: 'Booked', target: 'BOOKED_AT', type: 'DATE' },
            { source: 'Account', target: 'ACCOUNT', type: 'TEXT' },
            { source: 'Debit', target: 'DEBIT', type: 'NUMERIC(18,2)' },
            { source: 'Credit', target: 'CREDIT', type: 'NUMERIC(18,2)' },
        ],
    },
    {
        id: 'marketing_gcs', name: 'marketing_gcs', source: 'Google Cloud Storage', sourceDetail: 'gs://acme-marketing/spend/', format: 'CSV',
        target: 'LAKEHOUSE.SALES.MARKETING_SPEND', mode: 'scheduled', schedule: 'Daily 02:00 UTC', status: 'paused',
        lastLoadAt: MOCK_NOW - 9 * DAY, rows24h: 0, bytes24h: 0, errors24h: 0, compute: 'INGEST_WH',
        runs: ingestionRuns(5, 24, 0.05, 4_000), files: ingestionFiles(5, 'gs://acme-marketing/spend', 'csv'), errors: [],
        mapping: [
            { source: 'date', target: 'DAY', type: 'DATE' },
            { source: 'campaign', target: 'CAMPAIGN', type: 'TEXT' },
            { source: 'spend', target: 'SPEND', type: 'NUMERIC(18,2)' },
        ],
    },
];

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
    user: string;
    compute: string;
    statementType: StatementType;
    rows: number;
    bytesScanned: number;
    bytesSpilled: number;
    credits: number;
    sql: string;
    error: string | null;
}

const QUERY_TEMPLATES: { type: StatementType; sql: string }[] = [
    { type: 'SELECT', sql: 'SELECT region, sum(revenue) AS revenue\nFROM lakehouse.sales.daily_revenue\nWHERE day >= current_date - 30\nGROUP BY region\nORDER BY revenue DESC' },
    { type: 'SELECT', sql: 'SELECT a.name, count(*) AS opportunities, sum(o.amount) AS pipeline\nFROM lakehouse.crm.opportunities o\nJOIN lakehouse.crm.accounts a USING (account_id)\nWHERE o.stage NOT IN (\'won\', \'lost\')\nGROUP BY a.name' },
    { type: 'SELECT', sql: 'SELECT page, count(DISTINCT session_id) AS sessions\nFROM lakehouse.events.clickstream\nWHERE event_time > now() - interval \'1 day\'\nGROUP BY page\nORDER BY sessions DESC\nLIMIT 50' },
    { type: 'INSERT', sql: 'INSERT INTO lakehouse.sales.orders\nSELECT * FROM staging.orders_batch' },
    { type: 'MERGE', sql: 'MERGE INTO lakehouse.crm.accounts t\nUSING staging.accounts s ON t.account_id = s.account_id\nWHEN MATCHED THEN UPDATE SET name = s.name, region = s.region\nWHEN NOT MATCHED THEN INSERT VALUES (s.*)' },
    { type: 'CREATE', sql: 'CREATE OR REPLACE TABLE scratch.top_customers AS\nSELECT customer_id, sum(total) AS spend\nFROM lakehouse.sales.orders\nGROUP BY customer_id\nORDER BY spend DESC\nLIMIT 1000' },
    { type: 'COPY', sql: 'COPY INTO lakehouse.sales.orders\nFROM \'s3://acme-exports/orders/2026/11/30/\'\n(FORMAT parquet)' },
    { type: 'DELETE', sql: 'DELETE FROM lakehouse.events.clickstream\nWHERE event_time < now() - interval \'400 days\'' },
    { type: 'SELECT', sql: 'SELECT * FROM finance.ledger.journal_entries WHERE booked_at = \'2026-11-28\'' },
];

const QUERY_ERRORS = [
    'Division by zero (line 3, column 18)',
    'Column "revenu" does not exist, did you mean "revenue"? (line 1, column 16)',
    'Statement reached its timeout of 15 minutes and was canceled',
    'Insufficient privileges to operate on schema LEDGER',
];

export const HISTORY: HistoryQuery[] = (() => {
    const random = seededRandom(77);
    const queries: HistoryQuery[] = [];
    let time = MOCK_NOW;
    for (let i = 0; i < 160; ++i) {
        const template = pick(random, QUERY_TEMPLATES);
        const user = pick(random, USERS);
        const compute = template.type === 'COPY' || template.type === 'INSERT' ? 'INGEST_WH'
            : user.role === 'REPORTING' ? 'BI_DASHBOARDS' : pick(random, ['ANALYTICS_WH', 'ANALYTICS_WH', 'DATA_SCIENCE', 'ADHOC_XS']);
        const status: QueryStatus = i === 0 ? 'running' : i === 2 ? 'queued' : random() < 0.08 ? 'failed' : 'succeeded';
        const executeMs = Math.exp(between(random, Math.log(40), Math.log(400_000)));
        const bytesScanned = template.type === 'SELECT' ? Math.exp(between(random, Math.log(1e5), Math.log(8e11))) : between(random, 1e6, 5e9);
        queries.push({
            id: `01b${(0x3c2a9 + i * 7919).toString(16)}-0000-${(4011 + i).toString(16)}`,
            status,
            startedAt: time,
            queuedMs: random() < 0.2 ? between(random, 100, 30_000) : 0,
            compileMs: between(random, 5, 600),
            executeMs: status === 'queued' ? 0 : executeMs,
            user: user.name,
            compute,
            statementType: template.type,
            rows: status === 'failed' ? 0 : Math.round(between(random, 1, 2e6)),
            bytesScanned,
            bytesSpilled: random() < 0.1 ? bytesScanned * between(random, 0.05, 0.4) : 0,
            credits: executeMs / HOUR * CREDITS_PER_HOUR.L * between(random, 0.5, 1.5),
            sql: template.sql,
            error: status === 'failed' ? pick(random, QUERY_ERRORS) : null,
        });
        time -= between(random, 30_000, 20 * 60_000);
    }
    return queries;
})();

// ---------------------------------------------------------------------------------------------------------------------
// Usage

export interface UsageDay {
    day: number;
    /// Credits per compute pool, in the order of COMPUTE_POOLS
    credits: number[];
    /// Storage in TB
    storage: { active: number; timeTravel: number; failsafe: number };
    transferGb: number;
}

export const MONTHLY_BUDGET_CREDITS = 9_000;

export const USAGE_DAYS: UsageDay[] = (() => {
    const random = seededRandom(5);
    return Array.from({ length: 60 }, (_, i) => {
        const day = MOCK_NOW - (59 - i) * DAY;
        const weekday = new Date(day).getUTCDay();
        const weekend = weekday === 0 || weekday === 6;
        const factor = (weekend ? 0.35 : 1) * (1 + i / 200);
        const active = 18.4 + i * 0.09 + random() * 0.2;
        return {
            day,
            credits: [
                120 * factor * between(random, 0.8, 1.2),
                60 * factor * between(random, 0.8, 1.2),
                42 * between(random, 0.9, 1.1),
                38 * factor * between(random, 0.2, 1.6),
                3 * factor * between(random, 0, 2),
            ],
            storage: { active, timeTravel: active * 0.11, failsafe: active * 0.06 },
            transferGb: between(random, 20, 140) * factor,
        };
    });
})();

export const CREDITS_BY_USER = (() => {
    const random = seededRandom(9);
    return USERS.map(user => ({ user: user.name, role: user.role, credits: between(random, 40, 1800) }))
        .sort((a, b) => b.credits - a.credits);
})();

export interface BudgetAlert {
    name: string;
    scope: string;
    threshold: string;
    recipients: string;
    state: 'ok' | 'triggered' | 'muted';
}

export const BUDGET_ALERTS: BudgetAlert[] = [
    { name: 'Monthly budget 80%', scope: 'Account', threshold: '80% of 9,000 credits', recipients: 'ada.brooks@example.com, finance-ops', state: 'triggered' },
    { name: 'Monthly budget 100%', scope: 'Account', threshold: '100% of 9,000 credits, suspend ADHOC_XS', recipients: 'ada.brooks@example.com', state: 'ok' },
    { name: 'Ingest cap', scope: 'INGEST_WH', threshold: '60 credits per day', recipients: '#data-platform', state: 'ok' },
    { name: 'Data science spike', scope: 'DATA_SCIENCE', threshold: '3× the 7 day average', recipients: 'malik.osei@example.com', state: 'muted' },
];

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
    parent: string | null;
    description: string;
    grants: { object: string; privilege: string }[];
}

export const ADMIN_ROLES: AdminRole[] = [
    { name: 'ACCOUNTADMIN', parent: null, description: 'Everything in the account', grants: [{ object: 'ACCOUNT', privilege: 'OWNERSHIP' }] },
    { name: 'SECURITYADMIN', parent: 'ACCOUNTADMIN', description: 'Users, roles and network policies', grants: [{ object: 'ACCOUNT', privilege: 'MANAGE GRANTS' }, { object: 'ACCOUNT', privilege: 'CREATE USER' }] },
    { name: 'SYSADMIN', parent: 'ACCOUNTADMIN', description: 'Databases and compute', grants: [{ object: 'ACCOUNT', privilege: 'CREATE DATABASE' }, { object: 'ACCOUNT', privilege: 'CREATE COMPUTE POOL' }] },
    { name: 'ENGINEER', parent: 'SYSADMIN', description: 'Builds the pipelines and the models', grants: [{ object: 'LAKEHOUSE', privilege: 'ALL' }, { object: 'ANALYTICS_WH', privilege: 'USAGE' }, { object: 'DATA_SCIENCE', privilege: 'USAGE' }] },
    { name: 'LOADER', parent: 'ENGINEER', description: 'The ingestion pipelines', grants: [{ object: 'LAKEHOUSE.SALES', privilege: 'INSERT' }, { object: 'LAKEHOUSE.EVENTS', privilege: 'INSERT' }, { object: 'INGEST_WH', privilege: 'USAGE' }] },
    { name: 'ANALYST', parent: 'SYSADMIN', description: 'Reads the shared data', grants: [{ object: 'LAKEHOUSE', privilege: 'SELECT' }, { object: 'ANALYTICS_WH', privilege: 'USAGE' }, { object: 'ADHOC_XS', privilege: 'USAGE' }] },
    { name: 'REPORTING', parent: 'ANALYST', description: 'The dashboards of the BI tool', grants: [{ object: 'LAKEHOUSE.SALES', privilege: 'SELECT' }, { object: 'BI_DASHBOARDS', privilege: 'USAGE' }] },
];

export interface AdminKey {
    name: string;
    kind: 'Key pair' | 'OAuth client' | 'Personal access token';
    owner: string;
    createdAt: number;
    lastUsedAt: number | null;
    expiresAt: number | null;
}

export const ADMIN_KEYS: AdminKey[] = [
    { name: 'svc_ingest RSA key 2', kind: 'Key pair', owner: 'svc_ingest', createdAt: MOCK_NOW - 41 * DAY, lastUsedAt: MOCK_NOW - 4 * 60_000, expiresAt: null },
    { name: 'svc_ingest RSA key 1', kind: 'Key pair', owner: 'svc_ingest', createdAt: MOCK_NOW - 400 * DAY, lastUsedAt: MOCK_NOW - 41 * DAY, expiresAt: null },
    { name: 'BI tool', kind: 'OAuth client', owner: 'svc_bi', createdAt: MOCK_NOW - 210 * DAY, lastUsedAt: MOCK_NOW - 2 * 60_000, expiresAt: null },
    { name: 'DBDC Studio', kind: 'OAuth client', owner: 'ACCOUNTADMIN', createdAt: MOCK_NOW - 12 * DAY, lastUsedAt: MOCK_NOW - 60_000, expiresAt: null },
    { name: 'dbt CI', kind: 'Personal access token', owner: 'Malik Osei', createdAt: MOCK_NOW - 80 * DAY, lastUsedAt: MOCK_NOW - 3 * HOUR, expiresAt: MOCK_NOW + 10 * DAY },
];

export const NETWORK_POLICIES = [
    { name: 'CORPORATE', allowed: ['10.0.0.0/8', '203.0.113.0/24'], blocked: [], appliesTo: 'Account' },
    { name: 'INGEST_ONLY', allowed: ['198.51.100.14/32'], blocked: [], appliesTo: 'svc_ingest' },
    { name: 'BLOCK_TOR', allowed: [], blocked: ['192.0.2.0/24'], appliesTo: 'Account' },
];

export const ACCOUNT = {
    name: 'acme-analytics',
    region: 'eu-central-1 (Frankfurt)',
    edition: 'Enterprise',
    defaultCompute: 'ANALYTICS_WH',
    timezone: 'Europe/Berlin',
    retentionDays: 30,
};

export interface AuditEvent {
    time: number;
    actor: string;
    action: string;
    object: string;
    result: 'success' | 'denied';
}

export const AUDIT_LOG: AuditEvent[] = [
    { time: MOCK_NOW - 6 * 60_000, actor: 'Sofia Lind', action: 'GRANT ROLE', object: 'ANALYST TO Priya Raman', result: 'success' },
    { time: MOCK_NOW - 42 * 60_000, actor: 'Priya Raman', action: 'LOGIN', object: 'password', result: 'denied' },
    { time: MOCK_NOW - 43 * 60_000, actor: 'Priya Raman', action: 'LOGIN', object: 'password', result: 'denied' },
    { time: MOCK_NOW - 44 * 60_000, actor: 'system', action: 'LOCK USER', object: 'Priya Raman', result: 'success' },
    { time: MOCK_NOW - 3 * HOUR, actor: 'Ada Brooks', action: 'ALTER COMPUTE POOL', object: 'DATA_SCIENCE SET SIZE = XL', result: 'success' },
    { time: MOCK_NOW - 9 * HOUR, actor: 'Malik Osei', action: 'CREATE PIPELINE', object: 'marketing_gcs', result: 'success' },
    { time: MOCK_NOW - 26 * HOUR, actor: 'Lena Vogt', action: 'SELECT', object: 'FINANCE.LEDGER.JOURNAL_ENTRIES', result: 'denied' },
    { time: MOCK_NOW - 2 * DAY, actor: 'Ada Brooks', action: 'CREATE OAUTH CLIENT', object: 'DBDC Studio', result: 'success' },
];
