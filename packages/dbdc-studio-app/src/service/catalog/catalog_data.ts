// The fake catalog: the analytical tables of the lakehouse, the OLTP tables of Serverless Postgres and the tables that
// the lakes of BYOL federate, with their indexes (lookup, keyword and vector) and a property graph. Identifiers are
// lowercase, as Postgres folds them.
import { DAY, HOUR, MOCK_NOW, USERS, between, formatDate, formatDateTime, pick, seededRandom } from '../mock_data.js';

export type CatalogStore = 'lakehouse' | 'postgres' | 'lake';

/// The stores of the catalog, the groups of the tree
export const CATALOG_STORES: { id: CatalogStore; label: string; description: string }[] = [
    { id: 'lakehouse', label: 'Lakehouse', description: 'The analytical tables of Database.com' },
    { id: 'postgres', label: 'Serverless Postgres', description: 'The OLTP tables of the apps' },
    { id: 'lake', label: 'Your lakes', description: 'Federated through BYOL, read where they are' },
];

export type ObjectKind = 'table' | 'view' | 'materialized view' | 'property graph' | 'federated table';

export interface CatalogColumn {
    name: string;
    type: string;
    nullable: boolean;
    comment: string;
}

export interface CatalogGrant {
    grantee: string;
    type: 'role' | 'user';
    privilege: string;
}

export interface GraphVertex {
    label: string;
    table: string;
    key: string[];
    properties: string[];
}

export interface GraphEdge {
    label: string;
    table: string;
    source: { label: string; key: string[] };
    destination: { label: string; key: string[] };
    properties: string[];
}

export interface PropertyGraph {
    vertices: GraphVertex[];
    edges: GraphEdge[];
}

export interface CatalogObject {
    name: string;
    kind: ObjectKind;
    rows: number;
    owner: string;
    changedAt: number;
    comment: string;
    columns: CatalogColumn[];
    grants: CatalogGrant[];
    /// The vertices and edges of a property graph
    graph?: PropertyGraph;
    /// The table format of a federated table
    format?: 'Iceberg' | 'Delta';
}

export interface CatalogSchema {
    name: string;
    objects: CatalogObject[];
}

export interface CatalogDatabase {
    name: string;
    store: CatalogStore;
    comment: string;
    /// The BYOL connection of a lake
    connection?: string;
    schemas: CatalogSchema[];
}

const col = (name: string, type: string, nullable = false, comment = ''): CatalogColumn => ({ name, type, nullable, comment });

/// The people that may get a grant of their own, service accounts get theirs through roles
const PEOPLE = USERS.filter(user => !user.name.startsWith('svc_')).map(user => user.name);

function catalogObject(seed: number, name: string, kind: ObjectKind, columns: CatalogColumn[], comment: string, options: { rows?: [number, number]; store?: CatalogStore } = {}): CatalogObject {
    const random = seededRandom(seed);
    const [minRows, maxRows] = options.rows ?? [1e4, 5e8];
    const rows = kind === 'view' || kind === 'property graph' ? 0 : Math.round(between(random, minRows, maxRows));
    const store = options.store ?? 'lakehouse';
    const roleGrants: CatalogGrant[] = store === 'postgres'
        ? [
            { grantee: 'APP_SHOP', type: 'role', privilege: 'SELECT, INSERT, UPDATE, DELETE' },
            { grantee: 'ANALYST', type: 'role', privilege: 'SELECT' },
        ]
        : [
            { grantee: 'ANALYST', type: 'role', privilege: 'SELECT' },
            { grantee: 'REPORTING', type: 'role', privilege: 'SELECT' },
            ...(kind === 'table' ? [{ grantee: 'LOADER', type: 'role' as const, privilege: 'INSERT' }] : []),
        ];
    // Some objects are granted to people directly, e.g. for a project
    const userGrants: CatalogGrant[] = [];
    const direct = Math.floor(random() * 3);
    for (let i = 0; i < direct; ++i) {
        const grantee = pick(random, PEOPLE);
        if (userGrants.some(grant => grant.grantee === grantee)) continue;
        userGrants.push({ grantee, type: 'user', privilege: random() < 0.3 && kind === 'table' ? 'SELECT, UPDATE' : 'SELECT' });
    }
    return {
        name,
        kind,
        rows,
        owner: store === 'postgres' ? 'APP_SHOP' : pick(random, ['ENGINEER', 'LOADER', 'ANALYST']),
        changedAt: MOCK_NOW - Math.round(between(random, 0.1, 400)) * HOUR,
        comment,
        columns,
        grants: [...roleGrants, ...userGrants],
    };
}

/// An object with these grants to people instead of the random ones
const withUserGrants = (object: CatalogObject, grants: CatalogGrant[]): CatalogObject => ({
    ...object,
    grants: [...object.grants.filter(grant => grant.type === 'role'), ...grants],
});

const postgres = (seed: number, name: string, columns: CatalogColumn[], comment: string, rows: [number, number]) =>
    catalogObject(seed, name, 'table', columns, comment, { rows, store: 'postgres' });

const federated = (seed: number, name: string, format: 'Iceberg' | 'Delta', columns: CatalogColumn[], comment: string): CatalogObject => ({
    ...catalogObject(seed, name, 'federated table', columns, comment, { store: 'lake' }),
    format,
});

const COMMERCE_GRAPH: PropertyGraph = {
    vertices: [
        { label: 'Customer', table: 'lakehouse.sales.customers', key: ['customer_id'], properties: ['name', 'segment', 'country'] },
        { label: 'Order', table: 'lakehouse.sales.orders', key: ['order_id'], properties: ['ordered_at', 'status', 'total'] },
        { label: 'Product', table: 'lakehouse.sales.products', key: ['sku'], properties: ['name', 'brand', 'category'] },
    ],
    edges: [
        {
            label: 'PLACED', table: 'lakehouse.sales.orders',
            source: { label: 'Customer', key: ['customer_id'] }, destination: { label: 'Order', key: ['order_id'] },
            properties: ['ordered_at', 'channel'],
        },
        {
            label: 'CONTAINS', table: 'lakehouse.sales.order_items',
            source: { label: 'Order', key: ['order_id'] }, destination: { label: 'Product', key: ['sku'] },
            properties: ['quantity', 'price'],
        },
        {
            label: 'SIMILAR_TO', table: 'lakehouse.sales.product_pairs',
            source: { label: 'Product', key: ['sku'] }, destination: { label: 'Product', key: ['similar_sku'] },
            properties: ['score'],
        },
    ],
};

export const CATALOG: CatalogDatabase[] = [
    {
        name: 'lakehouse',
        store: 'lakehouse',
        comment: 'The shared data of the company',
        schemas: [
            {
                name: 'sales',
                objects: [
                    withUserGrants(catalogObject(21, 'orders', 'table', [
                        col('order_id', 'BIGINT', false, 'Primary key'),
                        col('customer_id', 'BIGINT'),
                        col('ordered_at', 'TIMESTAMP'),
                        col('status', 'TEXT'),
                        col('total', 'NUMERIC(18,2)'),
                        col('currency', 'CHAR(3)'),
                        col('channel', 'TEXT', true),
                    ], 'One row per order of the web shop and the stores'), [
                        { grantee: 'Lena Vogt', type: 'user', privilege: 'SELECT' },
                        { grantee: 'Priya Raman', type: 'user', privilege: 'SELECT, UPDATE' },
                    ]),
                    catalogObject(22, 'order_items', 'table', [
                        col('order_id', 'BIGINT'),
                        col('line', 'INTEGER'),
                        col('sku', 'TEXT'),
                        col('quantity', 'INTEGER'),
                        col('price', 'NUMERIC(18,2)'),
                    ], 'The items of the orders'),
                    catalogObject(25, 'customers', 'table', [
                        col('customer_id', 'BIGINT', false, 'Primary key'),
                        col('name', 'TEXT'),
                        col('segment', 'TEXT'),
                        col('country', 'CHAR(2)'),
                    ], 'The customers, merged from the shop and the CRM', { rows: [1e5, 4e6] }),
                    catalogObject(26, 'products', 'table', [
                        col('sku', 'TEXT', false, 'Primary key'),
                        col('name', 'TEXT'),
                        col('brand', 'TEXT'),
                        col('category', 'TEXT'),
                        col('description', 'TEXT'),
                        col('description_embedding', 'VECTOR(768)', true, 'Embedding of the description'),
                    ], 'The product catalog of the shop', { rows: [2e4, 9e4] }),
                    catalogObject(27, 'product_pairs', 'table', [
                        col('sku', 'TEXT'),
                        col('similar_sku', 'TEXT'),
                        col('score', 'REAL'),
                    ], 'Products bought together, refreshed nightly', { rows: [1e5, 1e6] }),
                    catalogObject(23, 'daily_revenue', 'materialized view', [
                        col('day', 'DATE'),
                        col('region', 'TEXT'),
                        col('revenue', 'NUMERIC(18,2)'),
                        col('orders', 'BIGINT'),
                    ], 'Revenue per day and region, refreshed hourly', { rows: [2e3, 2e4] }),
                    catalogObject(24, 'open_orders', 'view', [
                        col('order_id', 'BIGINT'),
                        col('customer_id', 'BIGINT'),
                        col('age_days', 'INTEGER'),
                    ], 'Orders that are not shipped yet'),
                    {
                        ...catalogObject(28, 'commerce_graph', 'property graph', [], 'Customers, their orders and the products in them, for graph queries with GRAPH_TABLE'),
                        graph: COMMERCE_GRAPH,
                    },
                ],
            },
            {
                name: 'crm',
                objects: [
                    catalogObject(31, 'accounts', 'table', [
                        col('account_id', 'TEXT', false, 'Salesforce id'),
                        col('name', 'TEXT'),
                        col('industry', 'TEXT', true),
                        col('region', 'TEXT'),
                        col('created_at', 'TIMESTAMP'),
                    ], 'Accounts synced from Salesforce CRM', { rows: [1e4, 1e5] }),
                    catalogObject(32, 'opportunities', 'table', [
                        col('opportunity_id', 'TEXT'),
                        col('account_id', 'TEXT'),
                        col('stage', 'TEXT'),
                        col('amount', 'NUMERIC(18,2)', true),
                        col('close_date', 'DATE', true),
                    ], 'Opportunities synced from Salesforce CRM', { rows: [1e4, 3e5] }),
                ],
            },
            {
                name: 'support',
                objects: [
                    catalogObject(35, 'tickets', 'table', [
                        col('ticket_id', 'BIGINT', false, 'Primary key'),
                        col('opened_at', 'TIMESTAMP'),
                        col('customer_id', 'BIGINT'),
                        col('subject', 'TEXT'),
                        col('body', 'TEXT'),
                        col('body_embedding', 'VECTOR(1024)', true, 'Embedding of the body'),
                        col('status', 'TEXT'),
                    ], 'The tickets of the support desk, searched by the support agents', { rows: [1.2e6, 1.9e6] }),
                ],
            },
            {
                name: 'events',
                objects: [
                    catalogObject(41, 'clickstream', 'table', [
                        col('event_id', 'UUID'),
                        col('session_id', 'UUID'),
                        col('event_time', 'TIMESTAMP'),
                        col('page', 'TEXT'),
                        col('payload', 'JSON', true),
                    ], 'Raw events of the web shop, streamed from Kafka'),
                ],
            },
        ],
    },
    {
        name: 'finance',
        store: 'lakehouse',
        comment: 'Restricted to the finance team',
        schemas: [
            {
                name: 'ledger',
                objects: [
                    catalogObject(51, 'journal_entries', 'table', [
                        col('entry_id', 'BIGINT'),
                        col('booked_at', 'DATE'),
                        col('account', 'TEXT'),
                        col('debit', 'NUMERIC(18,2)'),
                        col('credit', 'NUMERIC(18,2)'),
                    ], 'Monthly export of the ERP'),
                ],
            },
        ],
    },
    {
        name: 'shop_app',
        store: 'postgres',
        comment: 'The database of the web shop, Postgres 17',
        schemas: [
            {
                name: 'public',
                objects: [
                    postgres(61, 'customers', [
                        col('customer_id', 'BIGINT', false, 'Primary key'),
                        col('email', 'TEXT', false, 'Unique'),
                        col('name', 'TEXT'),
                        col('created_at', 'TIMESTAMPTZ'),
                    ], 'The accounts of the shop', [2e5, 6e5]),
                    postgres(62, 'carts', [
                        col('cart_id', 'BIGINT', false, 'Primary key'),
                        col('customer_id', 'BIGINT'),
                        col('created_at', 'TIMESTAMPTZ'),
                        col('updated_at', 'TIMESTAMPTZ'),
                    ], 'The open carts, removed 30 days after the last change', [4e4, 9e4]),
                    postgres(63, 'cart_items', [
                        col('cart_id', 'BIGINT'),
                        col('line', 'INTEGER'),
                        col('sku', 'TEXT'),
                        col('quantity', 'INTEGER'),
                    ], 'The items of the carts', [1e5, 3e5]),
                    postgres(64, 'payments', [
                        col('payment_id', 'UUID', false, 'Primary key'),
                        col('order_id', 'BIGINT'),
                        col('amount', 'NUMERIC(18,2)'),
                        col('state', 'TEXT'),
                        col('updated_at', 'TIMESTAMPTZ'),
                    ], 'The payments of the orders, the state of the payment provider', [1e6, 3e6]),
                ],
            },
            {
                name: 'auth',
                objects: [
                    postgres(65, 'sessions', [
                        col('token', 'TEXT', false, 'Unique'),
                        col('customer_id', 'BIGINT'),
                        col('expires_at', 'TIMESTAMPTZ'),
                    ], 'The sessions of the signed-in customers', [2e4, 8e4]),
                ],
            },
        ],
    },
    {
        name: 'acme_lake',
        store: 'lake',
        comment: 'The Unity Catalog of the data platform team',
        connection: 'acme_lake_uc',
        schemas: [
            {
                name: 'gold',
                objects: [
                    federated(71, 'customer_360', 'Delta', [
                        col('customer_id', 'BIGINT'),
                        col('lifetime_value', 'NUMERIC(18,2)'),
                        col('churn_risk', 'REAL'),
                        col('segment', 'TEXT'),
                    ], 'One row per customer, built by the data platform team'),
                    federated(72, 'product_events', 'Iceberg', [
                        col('event_time', 'TIMESTAMP'),
                        col('sku', 'TEXT'),
                        col('event', 'TEXT'),
                        col('customer_id', 'BIGINT', true),
                    ], 'Views, carts and purchases per product'),
                ],
            },
        ],
    },
    {
        name: 'marketing',
        store: 'lake',
        comment: 'The Iceberg tables of marketing in Snowflake Open Catalog',
        connection: 'marketing_iceberg',
        schemas: [
            {
                name: 'campaigns',
                objects: [
                    federated(81, 'campaign_performance', 'Iceberg', [
                        col('day', 'DATE'),
                        col('campaign', 'TEXT'),
                        col('impressions', 'BIGINT'),
                        col('clicks', 'BIGINT'),
                        col('spend', 'NUMERIC(18,2)'),
                    ], 'Daily performance of the campaigns'),
                    federated(82, 'ad_spend', 'Iceberg', [
                        col('day', 'DATE'),
                        col('channel', 'TEXT'),
                        col('spend', 'NUMERIC(18,2)'),
                    ], 'Spend per channel and day'),
                ],
            },
        ],
    },
];

/// The object of a qualified name, e.g. lakehouse.sales.orders
export function findObject(qualified: string): { database: CatalogDatabase; schema: CatalogSchema; object: CatalogObject } | null {
    const [databaseName, schemaName, objectName] = qualified.split('.');
    const database = CATALOG.find(candidate => candidate.name === databaseName);
    const schema = database?.schemas.find(candidate => candidate.name === schemaName);
    const object = schema?.objects.find(candidate => candidate.name === objectName);
    return database != null && schema != null && object != null ? { database, schema, object } : null;
}

/// The preview rows of a catalog object, generated from its column types
export function previewRows(object: CatalogObject, count = 20): string[][] {
    const random = seededRandom(object.name.length * 97 + object.columns.length);
    return Array.from({ length: count }, (_, row) => object.columns.map(column => {
        const type = column.type;
        if (column.nullable && random() < 0.1) return 'NULL';
        if (type.startsWith('BIGINT') || type.startsWith('INTEGER')) return String(1000 + row * 7 + Math.floor(random() * 5));
        if (type.startsWith('NUMERIC')) return between(random, 5, 900).toFixed(2);
        if (type === 'REAL') return random().toFixed(3);
        if (type.startsWith('TIMESTAMP')) return formatDateTime(MOCK_NOW - Math.floor(random() * 30 * DAY));
        if (type === 'DATE') return formatDate(MOCK_NOW - Math.floor(random() * 90 * DAY));
        if (type === 'UUID') return `${Math.floor(random() * 0xffffffff).toString(16).padStart(8, '0')}-…`;
        if (type.startsWith('VECTOR')) return `[${random().toFixed(3)}, ${(random() - 0.5).toFixed(3)}, …]`;
        if (type === 'CHAR(3)') return pick(random, ['EUR', 'USD', 'GBP']);
        if (type === 'CHAR(2)') return pick(random, ['DE', 'US', 'FR', 'GB']);
        if (type === 'JSON') return '{"ref":"…"}';
        if (column.name === 'status' || column.name === 'stage' || column.name === 'state') return pick(random, ['open', 'shipped', 'closed', 'won', 'lost']);
        if (column.name === 'region') return pick(random, ['EMEA', 'AMER', 'APAC']);
        if (column.name === 'email') return `${pick(random, ['ada', 'malik', 'lena', 'priya'])}${row}@example.com`;
        return pick(random, ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot']);
    }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Indexes

/// What an index serves, not how it is stored: lookups and ranges by value, full-text search, similarity search
export type IndexKind = 'lookup' | 'keyword' | 'vector';

export const INDEX_KIND_LABELS: Record<IndexKind, string> = {
    lookup: 'Lookup',
    keyword: 'Keyword',
    vector: 'Vector',
};

/// Ready: up to date with its table. Building: the first build runs. Behind: rows of the table wait for the index.
export type IndexStatus = 'ready' | 'building' | 'behind';

export interface LookupDetails {
    unique: boolean;
    primaryKey: boolean;
}

export interface KeywordDetails {
    analyzer: string;
    ranking: string;
    fields: { column: string; boost: number }[];
    documents: number;
    terms: number;
    avgTokens: number;
    synonyms: number;
    topTerms: { term: string; documents: number }[];
}

export interface VectorDetails {
    column: string;
    /// The text column that the embeddings are of
    source: string;
    model: string;
    dimensions: number;
    metric: 'Cosine' | 'Inner product' | 'Euclidean';
    algorithm: 'HNSW';
    m: number;
    efConstruction: number;
    efSearch: number;
    quantization: string;
    vectors: number;
    /// The share of the true 10 nearest neighbours that a search finds, measured on a sample
    recall: number;
    latencyP50: number;
    latencyP95: number;
    /// The nodes per layer of the HNSW graph, layer 0 first
    layers: number[];
}

export interface CatalogIndex {
    name: string;
    kind: IndexKind;
    /// The qualified name of the table
    object: string;
    columns: string[];
    status: IndexStatus;
    /// The share of the rows of the table in the index
    progress: number;
    /// The rows of the table that wait for the index
    pendingRows: number;
    entries: number;
    bytes: number;
    createdAt: number;
    /// The scans per day of the last 14 days, the oldest first
    scans: number[];
    lookup?: LookupDetails;
    keyword?: KeywordDetails;
    vector?: VectorDetails;
}

/// Scans per day: a weekday has more than a weekend, `perDay` around 0 stays 0, no scan before the index existed
function dailyScans(seed: number, perDay: number, createdAt: number): number[] {
    const random = seededRandom(seed);
    const today = Math.floor(MOCK_NOW / DAY) * DAY;
    return Array.from({ length: 14 }, (_, i) => {
        const day = today - (13 - i) * DAY;
        if (day + DAY <= createdAt) return 0;
        const weekday = new Date(day).getUTCDay();
        const factor = weekday === 0 || weekday === 6 ? 0.35 : 1;
        return Math.round(perDay * factor * between(random, 0.7, 1.3));
    });
}

function rowsOf(qualified: string): number {
    return findObject(qualified)?.object.rows ?? 0;
}

function index(seed: number, name: string, kind: IndexKind, object: string, columns: string[], options: {
    perDay: number;
    bytesPerEntry: number;
    status?: IndexStatus;
    progress?: number;
    pendingRows?: number;
    ageDays: number;
}): CatalogIndex {
    const rows = rowsOf(object);
    const progress = options.progress ?? 1;
    const createdAt = MOCK_NOW - options.ageDays * DAY;
    return {
        name,
        kind,
        object,
        columns,
        status: options.status ?? 'ready',
        progress,
        pendingRows: options.pendingRows ?? 0,
        entries: Math.round(rows * progress),
        bytes: Math.round(rows * progress * options.bytesPerEntry),
        createdAt,
        scans: dailyScans(seed, options.perDay, createdAt),
    };
}

const lookup = (seed: number, name: string, object: string, columns: string[], details: Partial<LookupDetails>, perDay: number, ageDays = 200): CatalogIndex => ({
    ...index(seed, name, 'lookup', object, columns, { perDay, bytesPerEntry: 24 + columns.length * 8, ageDays }),
    lookup: { unique: details.unique ?? false, primaryKey: details.primaryKey ?? false },
});

export const INDEXES: CatalogIndex[] = [
    lookup(101, 'customers_pkey', 'shop_app.public.customers', ['customer_id'], { unique: true, primaryKey: true }, 410_000),
    lookup(102, 'customers_email_key', 'shop_app.public.customers', ['email'], { unique: true }, 52_000),
    lookup(103, 'carts_pkey', 'shop_app.public.carts', ['cart_id'], { unique: true, primaryKey: true }, 180_000),
    lookup(104, 'carts_customer_id_idx', 'shop_app.public.carts', ['customer_id'], {}, 96_000),
    lookup(105, 'carts_created_at_idx', 'shop_app.public.carts', ['created_at'], {}, 0, 420),
    lookup(106, 'cart_items_pkey', 'shop_app.public.cart_items', ['cart_id', 'line'], { unique: true, primaryKey: true }, 240_000),
    lookup(107, 'payments_pkey', 'shop_app.public.payments', ['payment_id'], { unique: true, primaryKey: true }, 61_000),
    lookup(108, 'payments_order_id_idx', 'shop_app.public.payments', ['order_id'], {}, 33_000),
    lookup(109, 'sessions_token_key', 'shop_app.auth.sessions', ['token'], { unique: true }, 1_200_000),
    lookup(110, 'sessions_expires_at_idx', 'shop_app.auth.sessions', ['expires_at'], {}, 1_400),
    lookup(111, 'orders_customer_idx', 'lakehouse.sales.orders', ['customer_id', 'ordered_at'], {}, 8_600, 90),
    {
        ...index(121, 'tickets_text_kw', 'keyword', 'lakehouse.support.tickets', ['subject', 'body'], {
            perDay: 21_000, bytesPerEntry: 380, status: 'behind', progress: 0.993, pendingRows: 12_480, ageDays: 60,
        }),
        keyword: {
            analyzer: 'English, stemming and stop words',
            ranking: 'BM25 (k1 1.2, b 0.75)',
            fields: [{ column: 'subject', boost: 2 }, { column: 'body', boost: 1 }],
            documents: Math.round(rowsOf('lakehouse.support.tickets') * 0.993),
            terms: 2_384_120,
            avgTokens: 182,
            synonyms: 0,
            topTerms: [
                { term: 'refund', documents: 214_302 },
                { term: 'delivery', documents: 188_410 },
                { term: 'password', documents: 120_877 },
                { term: 'invoice', documents: 98_115 },
                { term: 'cancel', documents: 87_310 },
                { term: 'damaged', documents: 52_604 },
                { term: 'voucher', documents: 31_448 },
            ],
        },
    },
    {
        ...index(122, 'products_search_kw', 'keyword', 'lakehouse.sales.products', ['name', 'brand', 'description'], {
            perDay: 340_000, bytesPerEntry: 610, ageDays: 150,
        }),
        keyword: {
            analyzer: 'English with the synonyms of the shop',
            ranking: 'BM25 (k1 1.2, b 0.75)',
            fields: [{ column: 'name', boost: 3 }, { column: 'brand', boost: 2 }, { column: 'description', boost: 1 }],
            documents: rowsOf('lakehouse.sales.products'),
            terms: 96_410,
            avgTokens: 64,
            synonyms: 1_240,
            topTerms: [
                { term: 'cotton', documents: 9_820 },
                { term: 'black', documents: 8_412 },
                { term: 'organic', documents: 5_904 },
                { term: 'wireless', documents: 3_311 },
                { term: 'kids', documents: 2_870 },
                { term: 'steel', documents: 2_102 },
            ],
        },
    },
    {
        ...index(131, 'tickets_body_vec', 'vector', 'lakehouse.support.tickets', ['body_embedding'], {
            perDay: 6_400, bytesPerEntry: 1024 * 1 + 160, status: 'building', progress: 0.72, ageDays: 1,
        }),
        vector: {
            column: 'body_embedding', source: 'body', model: 'multilingual-e5-large', dimensions: 1024,
            metric: 'Cosine', algorithm: 'HNSW', m: 16, efConstruction: 200, efSearch: 80, quantization: 'Scalar, int8',
            vectors: Math.round(rowsOf('lakehouse.support.tickets') * 0.72),
            recall: 0.962, latencyP50: 4.1, latencyP95: 11.8,
            layers: [1_000_000, 62_400, 3_900, 240, 15, 1].map(count => Math.round(count * rowsOf('lakehouse.support.tickets') * 0.72 / 1e6)),
        },
    },
    {
        ...index(132, 'products_vec', 'vector', 'lakehouse.sales.products', ['description_embedding'], {
            perDay: 120_000, bytesPerEntry: 768 * 4 + 160, ageDays: 150,
        }),
        vector: {
            column: 'description_embedding', source: 'description', model: 'all-mpnet-base-v2', dimensions: 768,
            metric: 'Cosine', algorithm: 'HNSW', m: 24, efConstruction: 256, efSearch: 120, quantization: 'None, float32',
            vectors: rowsOf('lakehouse.sales.products'),
            recall: 0.987, latencyP50: 1.6, latencyP95: 3.9,
            layers: [1_000_000, 41_700, 1_740, 72, 3].map(count => Math.round(count * rowsOf('lakehouse.sales.products') / 1e6)),
        },
    },
];

/// The indexes of a table
export function indexesOf(qualified: string): CatalogIndex[] {
    return INDEXES.filter(candidate => candidate.object === qualified);
}

/// The statement that creates an index, as the index would be defined
export function indexDefinition(entry: CatalogIndex): string {
    if (entry.kind === 'lookup') {
        if (entry.lookup?.primaryKey) {
            return `ALTER TABLE ${entry.object}\n  ADD CONSTRAINT ${entry.name} PRIMARY KEY (${entry.columns.join(', ')});`;
        }
        return `CREATE ${entry.lookup?.unique ? 'UNIQUE ' : ''}INDEX ${entry.name}\n  ON ${entry.object} (${entry.columns.join(', ')});`;
    }
    if (entry.kind === 'keyword' && entry.keyword != null) {
        const fields = entry.keyword.fields.map(field => field.boost === 1 ? field.column : `${field.column} WITH (boost = ${field.boost})`);
        return `CREATE INDEX ${entry.name}\n  ON ${entry.object}\n  USING keyword (${fields.join(', ')})\n  WITH (analyzer = 'english'${entry.keyword.synonyms > 0 ? ", synonyms = 'shop'" : ''});`;
    }
    const vector = entry.vector!;
    const ops = vector.metric === 'Cosine' ? 'vector_cosine_ops' : vector.metric === 'Inner product' ? 'vector_ip_ops' : 'vector_l2_ops';
    return `CREATE INDEX ${entry.name}\n  ON ${entry.object}\n  USING hnsw (${vector.column} ${ops})\n  WITH (m = ${vector.m}, ef_construction = ${vector.efConstruction});`;
}
