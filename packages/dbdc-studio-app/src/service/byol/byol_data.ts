// The fake connections of BYOL, bring your own lake. The connectors and their labels follow the zero copy federation
// of Data Cloud: File Federation reads the open table files of a lake directly from its storage through its catalog,
// Query Federation sends the queries to the warehouse of the lake. File Federation is the default way, Query
// Federation is for the warehouses without it.
import { DAY, HOUR, MOCK_NOW } from '../mock_data.js';

export type FederationMethod = 'File Federation' | 'Query Federation';

export type ByolConnector = 'Databricks' | 'Snowflake' | 'Microsoft Fabric OneLake' | 'Google BigQuery' | 'Amazon Redshift';

export interface FederatedTable {
    /// schema.table in the lake
    name: string;
    format: 'Iceberg' | 'Delta' | 'Table';
    rows: number;
    /// The data files of the current snapshot, none for Query Federation
    files: number | null;
    snapshotAt: number;
    /// The qualified name in the catalog, null while the table is not mapped
    mappedTo: string | null;
}

export interface ByolConnection {
    id: string;
    name: string;
    connector: ByolConnector;
    method: FederationMethod;
    beta?: boolean;
    status: 'active' | 'expiring' | 'error';
    statusText: string;
    /// The catalog that knows the tables of the lake
    catalog: string;
    storage: string;
    /// Storage Type of a File Federation connection: the catalog vends the credentials of the storage
    storageType: string | null;
    /// The URL of the catalog or the warehouse
    connectionDetails: string;
    authentication: string;
    /// The database of the connection in the catalog
    database: string | null;
    createdBy: string;
    createdAt: number;
    lastSyncAt: number;
    /// What the queries read in the last 7 days
    bytesRead7d: number;
    queries7d: number;
    tables: FederatedTable[];
}

/// The connectors of a new connection, File Federation first: it reads the files without the compute of the lake
export const BYOL_CONNECTORS: { method: FederationMethod; connector: ByolConnector; detail: string; beta?: boolean }[] = [
    { method: 'File Federation', connector: 'Databricks', detail: 'Delta and Iceberg tables through Unity Catalog, on AWS or Azure' },
    { method: 'File Federation', connector: 'Snowflake', detail: 'Iceberg tables through Snowflake Open Catalog' },
    { method: 'File Federation', connector: 'Microsoft Fabric OneLake', detail: 'Delta tables of a Fabric lakehouse', beta: true },
    { method: 'Query Federation', connector: 'Snowflake', detail: 'Queries run in a Snowflake warehouse' },
    { method: 'Query Federation', connector: 'Databricks', detail: 'Queries run in a SQL warehouse, also on GCP' },
    { method: 'Query Federation', connector: 'Google BigQuery', detail: 'Queries run in BigQuery' },
    { method: 'Query Federation', connector: 'Amazon Redshift', detail: 'Queries run in Redshift' },
];

export const BYOL_CONNECTIONS: ByolConnection[] = [
    {
        id: 'acme_lake_uc',
        name: 'acme_lake_uc',
        connector: 'Databricks',
        method: 'File Federation',
        status: 'active',
        statusText: 'Active',
        catalog: 'Unity Catalog, workspace acme-data-platform',
        storage: 'Amazon S3, eu-central-1',
        storageType: 'CATALOG_PROVIDED',
        connectionDetails: 'https://dbc-4f2a91.cloud.databricks.com/api/2.1/unity-catalog/iceberg-rest',
        authentication: 'Personal access token',
        database: 'acme_lake',
        createdBy: 'Malik Osei',
        createdAt: MOCK_NOW - 74 * DAY,
        lastSyncAt: MOCK_NOW - 12 * 60_000,
        bytesRead7d: 9.4e12,
        queries7d: 18_240,
        tables: [
            { name: 'gold.customer_360', format: 'Delta', rows: 4_120_000, files: 212, snapshotAt: MOCK_NOW - 2 * HOUR, mappedTo: 'acme_lake.gold.customer_360' },
            { name: 'gold.product_events', format: 'Iceberg', rows: 2_840_000_000, files: 18_406, snapshotAt: MOCK_NOW - 20 * 60_000, mappedTo: 'acme_lake.gold.product_events' },
            { name: 'silver.web_sessions', format: 'Delta', rows: 910_000_000, files: 6_120, snapshotAt: MOCK_NOW - HOUR, mappedTo: null },
            { name: 'silver.returns', format: 'Iceberg', rows: 3_400_000, files: 88, snapshotAt: MOCK_NOW - 9 * HOUR, mappedTo: null },
        ],
    },
    {
        id: 'marketing_iceberg',
        name: 'marketing_iceberg',
        connector: 'Snowflake',
        method: 'File Federation',
        status: 'active',
        statusText: 'Active',
        catalog: 'Snowflake Open Catalog, catalog marketing',
        storage: 'Amazon S3, us-east-1',
        storageType: 'CATALOG_PROVIDED',
        connectionDetails: 'https://acme-marketing.snowflakecomputing.com/polaris/api/catalog',
        authentication: 'OAuth client credentials',
        database: 'marketing',
        createdBy: 'Lena Vogt',
        createdAt: MOCK_NOW - 31 * DAY,
        lastSyncAt: MOCK_NOW - 40 * 60_000,
        bytesRead7d: 1.1e12,
        queries7d: 4_310,
        tables: [
            { name: 'campaigns.campaign_performance', format: 'Iceberg', rows: 18_400_000, files: 940, snapshotAt: MOCK_NOW - 5 * HOUR, mappedTo: 'marketing.campaigns.campaign_performance' },
            { name: 'campaigns.ad_spend', format: 'Iceberg', rows: 2_100_000, files: 61, snapshotAt: MOCK_NOW - 5 * HOUR, mappedTo: 'marketing.campaigns.ad_spend' },
        ],
    },
    {
        id: 'finance_onelake',
        name: 'finance_onelake',
        connector: 'Microsoft Fabric OneLake',
        method: 'File Federation',
        beta: true,
        status: 'expiring',
        statusText: 'Secret expires in 5 days',
        catalog: 'OneLake, workspace Finance',
        storage: 'OneLake, West Europe',
        storageType: 'CATALOG_PROVIDED',
        connectionDetails: 'https://onelake.dfs.fabric.microsoft.com/Finance/Ledger.Lakehouse',
        authentication: 'Service principal',
        database: null,
        createdBy: 'Ada Brooks',
        createdAt: MOCK_NOW - 9 * DAY,
        lastSyncAt: MOCK_NOW - 3 * HOUR,
        bytesRead7d: 2.2e11,
        queries7d: 380,
        tables: [
            { name: 'ledger.gl_balances', format: 'Delta', rows: 5_400_000, files: 120, snapshotAt: MOCK_NOW - DAY, mappedTo: null },
            { name: 'ledger.cost_centers', format: 'Delta', rows: 1_840, files: 1, snapshotAt: MOCK_NOW - 6 * DAY, mappedTo: null },
        ],
    },
    {
        id: 'ads_bigquery',
        name: 'ads_bigquery',
        connector: 'Google BigQuery',
        method: 'Query Federation',
        status: 'active',
        statusText: 'Active',
        catalog: 'Project acme-ads, dataset reporting',
        storage: 'BigQuery, EU',
        storageType: null,
        connectionDetails: 'https://bigquery.googleapis.com/bigquery/v2/projects/acme-ads',
        authentication: 'Service account key',
        database: null,
        createdBy: 'Priya Raman',
        createdAt: MOCK_NOW - 120 * DAY,
        lastSyncAt: MOCK_NOW - 2 * HOUR,
        bytesRead7d: 3.0e11,
        queries7d: 1_920,
        tables: [
            { name: 'reporting.ad_clicks', format: 'Table', rows: 640_000_000, files: null, snapshotAt: MOCK_NOW - HOUR, mappedTo: null },
            { name: 'reporting.conversions', format: 'Table', rows: 12_000_000, files: null, snapshotAt: MOCK_NOW - HOUR, mappedTo: null },
        ],
    },
    {
        id: 'legacy_redshift',
        name: 'legacy_redshift',
        connector: 'Amazon Redshift',
        method: 'Query Federation',
        status: 'error',
        statusText: 'Authentication failed 3 h ago',
        catalog: 'Database dwh, schema public',
        storage: 'Redshift, eu-central-1',
        storageType: null,
        connectionDetails: 'jdbc:redshift://dwh.c8k2.eu-central-1.redshift.amazonaws.com:5439/dwh',
        authentication: 'Username and password',
        database: null,
        createdBy: 'Tomás Rey',
        createdAt: MOCK_NOW - 400 * DAY,
        lastSyncAt: MOCK_NOW - 3 * HOUR,
        bytesRead7d: 4.0e10,
        queries7d: 96,
        tables: [
            { name: 'public.orders_2019', format: 'Table', rows: 48_000_000, files: null, snapshotAt: MOCK_NOW - 300 * DAY, mappedTo: null },
        ],
    },
];
