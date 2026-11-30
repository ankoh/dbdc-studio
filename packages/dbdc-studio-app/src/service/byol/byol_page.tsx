// BYOL, bring your own lake: the lakes that Database.com reads where they are, without copying them. File Federation
// reads the Iceberg and Delta files of a lake through its catalog, Query Federation runs the queries in the warehouse
// of the lake. The list of the connections, the detail of a connection with its tables, and a new connection. The
// labels follow the zero copy federation of Data Cloud. A mock with fake data.
import * as React from 'react';
import * as styles from './byol_page.module.css';
import * as layouts from '../service_layouts.module.css';

import { useNavigate, useParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { Sheet } from '@akohn/dashql-react/components/sheet';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { KeyValueList, ResponsiveTable, Section, ServicePage, StatTiles, StatusLabel, type Column, type Status } from '../service_page.js';
import { formatAgo, formatBytes, formatCount } from '../mock_data.js';
import { BYOL_CONNECTIONS, BYOL_CONNECTORS, type ByolConnection, type FederatedTable, type FederationMethod } from './byol_data.js';

const STATUS: Record<ByolConnection['status'], Status> = { active: 'good', expiring: 'warning', error: 'critical' };

const METHOD_NOTES: Record<FederationMethod, string> = {
    'File Federation': 'Reads the Iceberg and Delta files from the storage of the lake through its catalog. The warehouse of the lake does not run, Database.com scans the files.',
    'Query Federation': 'Sends the queries to the warehouse of the lake. It runs them and bills them there, Database.com reads the results.',
};

function MethodTag(props: { method: FederationMethod; beta?: boolean }): React.ReactElement {
    return (
        <span className={classNames(layouts.chip, props.method === 'File Federation' && styles.file_chip)}>
            {props.method}{props.beta ? ', beta' : ''}
        </span>
    );
}

/// A new connection: the connector first, File Federation on top, then its settings
function NewConnectionSheet(props: { onClose: () => void }): React.ReactElement {
    const [choice, setChoice] = React.useState<(typeof BYOL_CONNECTORS)[number] | null>(null);
    const methods: FederationMethod[] = ['File Federation', 'Query Federation'];
    return (
        <Sheet title={choice == null ? 'New connection' : `${choice.connector}, ${choice.method}`} onClose={props.onClose} data-testid="byol-new-connection">
            <div className={layouts.sheet_body}>
                {choice == null ? methods.map(method => (
                    <section key={method} className={styles.method}>
                        <h3 className={layouts.sheet_heading}>
                            {method}{method === 'File Federation' && <span className={styles.recommended}>Recommended</span>}
                        </h3>
                        <p className={styles.method_note}>{METHOD_NOTES[method]}</p>
                        <div className={styles.connectors}>
                            {BYOL_CONNECTORS.filter(connector => connector.method === method).map(connector => (
                                <button key={connector.connector} type="button" className={styles.connector} onClick={() => setChoice(connector)}>
                                    <span className={styles.connector_name}>{connector.connector}{connector.beta ? ' (beta)' : ''}</span>
                                    <span className={styles.connector_detail}>{connector.detail}</span>
                                </button>
                            ))}
                        </div>
                    </section>
                )) : (
                    <>
                        <p className={styles.method_note}>{METHOD_NOTES[choice.method]}</p>
                        <div className={layouts.form}>
                            <label className={layouts.field}><span>Connection name</span><input defaultValue={`${choice.connector.split(' ')[0].toLowerCase()}_lake`} /></label>
                            {choice.method === 'File Federation' ? (
                                <>
                                    <label className={layouts.field}><span>Storage Type</span>
                                        <select defaultValue="CATALOG_PROVIDED">
                                            <option value="CATALOG_PROVIDED">CATALOG_PROVIDED, the catalog vends the credentials</option>
                                            <option value="EXTERNAL">EXTERNAL, credentials of the storage</option>
                                        </select>
                                    </label>
                                    <label className={layouts.field}><span>Connection Details, the URL of the catalog</span>
                                        <input placeholder={choice.connector === 'Databricks' ? 'https://<workspace>/api/2.1/unity-catalog/iceberg-rest' : 'https://<catalog>/api/catalog'} />
                                    </label>
                                </>
                            ) : (
                                <label className={layouts.field}><span>Connection Details, the URL of the warehouse</span><input placeholder="https://" /></label>
                            )}
                            <label className={layouts.field}><span>Authentication</span>
                                <select defaultValue="token">
                                    <option value="token">{choice.connector === 'Databricks' ? 'Personal access token' : 'OAuth client credentials'}</option>
                                    <option value="principal">Service principal</option>
                                </select>
                            </label>
                        </div>
                        <div className={layouts.button_row}>
                            <Button onClick={() => setChoice(null)}>Back</Button>
                            <span className={layouts.spacer} />
                            <Button variant={ButtonVariant.Primary} onClick={props.onClose}>Test and save</Button>
                        </div>
                    </>
                )}
            </div>
        </Sheet>
    );
}

function ConnectionList(): React.ReactElement {
    const navigate = useNavigate();
    const [creating, setCreating] = React.useState(false);
    const files = BYOL_CONNECTIONS.filter(connection => connection.method === 'File Federation').length;
    const tables = BYOL_CONNECTIONS.flatMap(connection => connection.tables);
    const attention = BYOL_CONNECTIONS.filter(connection => connection.status !== 'active');
    const columns: Column<ByolConnection>[] = [
        { key: 'name', header: 'Connection', narrow: 'title', render: connection => <strong>{connection.name}</strong> },
        { key: 'connector', header: 'Connector', width: '170px', render: connection => connection.connector },
        { key: 'method', header: 'Method', width: '150px', render: connection => <MethodTag method={connection.method} beta={connection.beta} /> },
        { key: 'catalog', header: 'Catalog', narrow: 'hidden', render: connection => connection.catalog },
        { key: 'tables', header: 'Tables', width: '70px', align: 'end', render: connection => connection.tables.length },
        { key: 'status', header: 'Status', width: '200px', narrow: 'trailing', render: connection => <StatusLabel status={STATUS[connection.status]} label={connection.statusText} /> },
    ];
    return (
        <ServicePage
            id="byol"
            title="Bring your own lake"
            description="The lakes that Database.com reads where they are, without copying their data"
            actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary} onClick={() => setCreating(true)}>New connection</Button>}
        >
            <StatTiles tiles={[
                { label: 'Connections', value: String(BYOL_CONNECTIONS.length), detail: `${files} File Federation, ${BYOL_CONNECTIONS.length - files} Query Federation` },
                { label: 'Tables', value: String(tables.length), detail: `${tables.filter(table => table.mappedTo != null).length} in the catalog` },
                { label: 'Read, 7 days', value: formatBytes(BYOL_CONNECTIONS.reduce((sum, connection) => sum + connection.bytesRead7d, 0)), detail: `${formatCount(BYOL_CONNECTIONS.reduce((sum, connection) => sum + connection.queries7d, 0))} queries` },
                {
                    label: 'Need attention', value: String(attention.length),
                    detail: attention.map(connection => connection.name).join(', ') || 'None',
                    status: attention.some(connection => connection.status === 'error') ? 'critical' : attention.length > 0 ? 'warning' : undefined,
                },
            ]} />
            <Section title="Connections" flush>
                <ResponsiveTable
                    aria-label="Connections"
                    columns={columns}
                    rows={BYOL_CONNECTIONS}
                    rowKey={connection => connection.id}
                    onRowClick={connection => navigate(`/byol/${connection.id}`)}
                />
            </Section>
            {creating && <NewConnectionSheet onClose={() => setCreating(false)} />}
        </ServicePage>
    );
}

function ConnectionDetail(props: { connection: ByolConnection }): React.ReactElement {
    const { connection } = props;
    const navigate = useNavigate();
    const mapped = connection.tables.filter(table => table.mappedTo != null).length;
    const tableColumns: Column<FederatedTable>[] = [
        { key: 'name', header: 'Table in the lake', narrow: 'title', render: table => table.name },
        { key: 'format', header: 'Format', width: '80px', render: table => table.format },
        { key: 'rows', header: 'Rows', width: '80px', align: 'end', render: table => formatCount(table.rows) },
        { key: 'files', header: 'Files', width: '80px', align: 'end', narrow: 'hidden', render: table => table.files == null ? '—' : formatCount(table.files) },
        { key: 'snapshot', header: 'Snapshot', width: '100px', render: table => formatAgo(table.snapshotAt) },
        {
            key: 'catalog', header: 'In the catalog', narrow: 'trailing', render: table => table.mappedTo == null
                ? <span className={layouts.muted}>Not mapped</span>
                : (
                    <button type="button" className={styles.link} onClick={event => {
                        event.stopPropagation();
                        navigate(`/catalog?object=${encodeURIComponent(table.mappedTo!)}`);
                    }}>{table.mappedTo}</button>
                ),
        },
    ];
    return (
        <ServicePage
            id="byol"
            title={connection.name}
            description={`${connection.connector}, ${connection.method}${connection.beta ? ' (beta)' : ''}`}
            back={{ label: 'Bring your own lake', onClick: () => navigate('/byol') }}
            actions={<Button size={ButtonSize.Small}>Sync metadata</Button>}
        >
            {connection.status === 'error' && <div className={layouts.error_box} role="alert">{connection.statusText}. Update the credentials of the connection.</div>}
            <StatTiles tiles={[
                { label: 'Status', value: connection.status === 'active' ? 'Active' : connection.status === 'expiring' ? 'Expiring' : 'Failed', detail: connection.status === 'active' ? `Metadata synced ${formatAgo(connection.lastSyncAt)}` : connection.statusText, status: STATUS[connection.status] },
                { label: 'Tables', value: String(connection.tables.length), detail: `${mapped} in the catalog` },
                { label: 'Read, 7 days', value: formatBytes(connection.bytesRead7d), detail: connection.method === 'File Federation' ? 'From the files of the lake' : 'Results of the warehouse' },
                { label: 'Queries, 7 days', value: formatCount(connection.queries7d), detail: `${formatCount(connection.queries7d / 7)} per day` },
            ]} />
            <div className={layouts.columns}>
                <Section title="Connection">
                    <KeyValueList items={[
                        ['Connector', connection.connector],
                        ['Method', <MethodTag key="method" method={connection.method} beta={connection.beta} />],
                        ['Catalog', connection.catalog],
                        ['Storage', connection.storage],
                        ...(connection.storageType != null ? [['Storage Type', <span key="type" className={layouts.mono}>{connection.storageType}</span>] as [string, React.ReactNode]] : []),
                        ['Connection Details', <span key="url" className={classNames(layouts.mono, styles.url)}>{connection.connectionDetails}</span>],
                        ['Authentication', connection.authentication],
                        ['Created', `${formatAgo(connection.createdAt)} by ${connection.createdBy}`],
                    ]} />
                </Section>
                <Section title="In the catalog">
                    {connection.database != null ? (
                        <div className={styles.catalog_link}>
                            <p className={styles.method_note}>The mapped tables are in the database <strong>{connection.database}</strong> of the catalog, as federated tables.</p>
                            <div className={layouts.button_row}>
                                <Button size={ButtonSize.Small} onClick={() => navigate(`/catalog?object=${encodeURIComponent(connection.tables.find(table => table.mappedTo != null)?.mappedTo ?? '')}`)}>
                                    Open {connection.database} in the catalog
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className={styles.catalog_link}>
                            <p className={styles.method_note}>No table of the lake is mapped yet. Map them into a database of the catalog to query them.</p>
                            <div className={layouts.button_row}><Button size={ButtonSize.Small} variant={ButtonVariant.Primary}>Map to a database</Button></div>
                        </div>
                    )}
                </Section>
            </div>
            <Section title={`${connection.tables.length} tables`} flush>
                <ResponsiveTable aria-label="Tables of the lake" columns={tableColumns} rows={connection.tables} rowKey={table => table.name} />
            </Section>
        </ServicePage>
    );
}

export default function ByolPage(): React.ReactElement {
    const id = useParams()['*'] ?? '';
    const connection = BYOL_CONNECTIONS.find(candidate => candidate.id === id);
    return connection != null ? <ConnectionDetail key={connection.id} connection={connection} /> : <ConnectionList />;
}
