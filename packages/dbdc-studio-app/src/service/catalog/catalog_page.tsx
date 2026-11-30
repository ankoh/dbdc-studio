// Catalog: what the account stores. Two parts: the objects and the indexes. The objects are grouped by their store,
// the lakehouse, Serverless Postgres and the lakes of BYOL, in their databases and schemas. Two panes on a wide window:
// the stores with the search, and a schema with its objects or an object with its columns, indexes, a preview and its
// grants, or the graph of a property graph. A phone shows one of them at a time. The location is in the URL
// (?schema=<database>.<schema>, ?object=<database>.<schema>.<name>), so that the back of the browser goes up.
// The indexes are a part of their own, see index_pages.tsx. A mock with fake data.
import * as React from 'react';
import * as styles from './catalog_page.module.css';
import * as layouts from '../service_layouts.module.css';
import symbolUrl from '@akohn/dashql-svg-symbols';

import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { TextInput } from '@akohn/dashql-react/components/text_input';
import { SearchIcon } from '@akohn/dashql-react/components/symbol_icon';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { ResponsiveTable, ServicePage, TabBar, useNarrow, type Column } from '../service_page.js';
import { useOpenInWorkbook } from '../open_in_workbook.js';
import { formatAgo, formatCount } from '../mock_data.js';
import { BYOL_CONNECTIONS } from '../byol/byol_data.js';
import { GraphDiagram } from './graph_diagram.js';
import { useCatalogTabs } from './catalog_tabs.js';
import { IndexDetailPage, IndexListPage, IndexStatusLabel } from './index_pages.js';
import {
    CATALOG,
    CATALOG_STORES,
    INDEX_KIND_LABELS,
    indexesOf,
    previewRows,
    type CatalogColumn,
    type CatalogDatabase,
    type CatalogGrant,
    type CatalogIndex,
    type CatalogObject,
    type CatalogSchema,
    type GraphEdge,
    type GraphVertex,
} from './catalog_data.js';

type DetailTab = 'columns' | 'indexes' | 'preview' | 'grants' | 'graph';
const DETAIL_TAB_LABELS: Record<DetailTab, string> = { columns: 'Columns', indexes: 'Indexes', preview: 'Preview', grants: 'Grants', graph: 'Graph' };

/// The tabs of the detail of an object: a graph has its vertices and edges instead of columns, a view no index
function detailTabs(object: CatalogObject): DetailTab[] {
    if (object.kind === 'property graph') return ['graph', 'grants'];
    if (object.kind === 'view') return ['columns', 'preview', 'grants'];
    return ['columns', 'indexes', 'preview', 'grants'];
}

/// The icon of a kind of object, a symbol of @akohn/dashql-react/symbols.svg
const KIND_ICONS: Record<CatalogObject['kind'], string> = {
    'table': 'table_16',
    'view': 'eye_16',
    'materialized view': 'stack_16',
    'property graph': 'graph_16',
    'federated table': 'link_16',
};

function Glyph(props: { id: string; className?: string }): React.ReactElement {
    return (
        <svg width="14px" height="14px" aria-hidden="true" className={classNames(styles.icon, props.className)}>
            <use xlinkHref={`${symbolUrl}#${props.id}`} />
        </svg>
    );
}

/// Where the catalog is: a schema, or an object of a schema
interface Location {
    database: CatalogDatabase;
    schema: CatalogSchema;
    object: CatalogObject | null;
}

/// The location of a qualified name, null if the catalog has no such schema or object
function findLocation(qualified: string | null, withObject: boolean): Location | null {
    if (qualified == null) return null;
    const [databaseName, schemaName, objectName] = qualified.split('.');
    const database = CATALOG.find(candidate => candidate.name === databaseName);
    const schema = database?.schemas.find(candidate => candidate.name === schemaName);
    if (database == null || schema == null) return null;
    if (!withObject) return { database, schema, object: null };
    const object = schema.objects.find(candidate => candidate.name === objectName);
    return object == null ? null : { database, schema, object };
}

/// A wide window starts at the first schema of the lakehouse
const DEFAULT_SCHEMA = findLocation('lakehouse.sales', false)!;

/// The stores with their databases and schemas. A search keeps the schemas with matching objects and lists the
/// matches below their schema.
function SchemaTree(props: { location: Location | null; search: string; onSchema: (qualified: string) => void; onObject: (qualified: string) => void }): React.ReactElement {
    const search = props.search.trim().toLowerCase();
    const matches = (schema: CatalogSchema) => search === '' ? [] : schema.objects.filter(object => object.name.includes(search));
    return (
        <div className={styles.tree}>
            {CATALOG_STORES.map(store => {
                const databases = CATALOG.filter(database => database.store === store.id).map(database => ({
                    database,
                    schemas: database.schemas.filter(schema => search === '' || schema.name.includes(search) || matches(schema).length > 0),
                })).filter(entry => search === '' || entry.schemas.length > 0);
                if (databases.length === 0) return null;
                return (
                    <div key={store.id} className={styles.tree_store}>
                        <div className={styles.tree_store_label} title={store.description}>{store.label}</div>
                        <ul aria-label={store.label}>
                            {databases.map(({ database, schemas }) => (
                                <li key={database.name}>
                                    <div className={styles.tree_database} title={database.comment}>
                                        <Glyph id={store.id === 'lake' ? 'link_16' : 'database_16'} />
                                        {database.name}
                                    </div>
                                    <ul>
                                        {schemas.map(schema => {
                                            const qualified = `${database.name}.${schema.name}`;
                                            const here = props.location?.database === database && props.location.schema === schema;
                                            return (
                                                <li key={schema.name}>
                                                    <button
                                                        type="button"
                                                        className={classNames(styles.tree_schema, here && styles.tree_selected)}
                                                        aria-current={here && props.location?.object == null ? 'page' : undefined}
                                                        onClick={() => props.onSchema(qualified)}
                                                    >
                                                        <span>{schema.name}</span>
                                                        <span className={styles.tree_count}>{schema.objects.length}</span>
                                                    </button>
                                                    {matches(schema).length > 0 && (
                                                        <ul aria-label={`Matches in ${qualified}`}>
                                                            {matches(schema).map(object => (
                                                                <li key={object.name}>
                                                                    <button
                                                                        type="button"
                                                                        className={classNames(styles.tree_object, props.location?.object === object && styles.tree_selected)}
                                                                        onClick={() => props.onObject(`${qualified}.${object.name}`)}
                                                                    >
                                                                        <Glyph id={KIND_ICONS[object.kind]} />
                                                                        <span>{object.name}</span>
                                                                    </button>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </li>
                            ))}
                        </ul>
                    </div>
                );
            })}
        </div>
    );
}

/// The line above the title of a view: the way back on a phone, where the view is in the catalog on a wide window
function ViewTrail(props: { narrow: boolean; back: { label: string; onClick: () => void }; trail: React.ReactNode }): React.ReactElement {
    return props.narrow ? (
        <button type="button" className={styles.trail_back} onClick={props.back.onClick}>
            <Glyph id="chevron_left_16" />
            {props.back.label}
        </button>
    ) : (
        <div className={styles.trail}>{props.trail}</div>
    );
}

/// A schema: its objects with their kind, rows, owner and age
function SchemaView(props: { location: Location; search: string; narrow: boolean; onBack: () => void; onObject: (qualified: string) => void }): React.ReactElement {
    const { database, schema } = props.location;
    const store = CATALOG_STORES.find(candidate => candidate.id === database.store)!;
    const search = props.search.trim().toLowerCase();
    const objects = schema.objects.filter(object => search === '' || object.name.includes(search));
    const columns: Column<CatalogObject>[] = [
        {
            key: 'name', header: 'Name', narrow: 'title', render: object => (
                <span className={styles.object_name}>
                    <Glyph id={KIND_ICONS[object.kind]} />
                    {object.name}
                </span>
            ),
        },
        { key: 'kind', header: 'Kind', width: '150px', render: object => object.kind },
        { key: 'rows', header: 'Rows', width: '90px', align: 'end', narrow: 'trailing', render: object => object.kind === 'view' || object.kind === 'property graph' ? '—' : formatCount(object.rows) },
        { key: 'owner', header: 'Owner', width: '110px', render: object => object.owner },
        { key: 'changed', header: 'Changed', width: '100px', render: object => formatAgo(object.changedAt) },
        { key: 'comment', header: 'Comment', fill: true, narrow: 'hidden', render: object => <span className={layouts.muted}>{object.comment}</span> },
    ];
    return (
        <div className={styles.view}>
            <header className={styles.view_header}>
                <ViewTrail
                    narrow={props.narrow}
                    back={{ label: 'Databases', onClick: props.onBack }}
                    trail={<>{store.label}<span aria-hidden="true">›</span>{database.name}</>}
                />
                <div className={styles.view_title_row}>
                    <h2 className={styles.view_title}>{schema.name}</h2>
                    <span className={layouts.muted}>{schema.objects.length} {schema.objects.length === 1 ? 'object' : 'objects'}</span>
                </div>
                {props.narrow && <p className={styles.view_comment}>{database.name} in {store.label}</p>}
            </header>
            <ResponsiveTable
                aria-label="Objects"
                columns={columns}
                rows={objects}
                rowKey={object => object.name}
                onRowClick={object => props.onObject(`${database.name}.${schema.name}.${object.name}`)}
                empty="No object of this schema matches the search"
            />
        </div>
    );
}

/// The grants of an object: to roles, and to people directly
function GrantsTable(props: { grants: CatalogGrant[] }): React.ReactElement {
    const roles = props.grants.filter(grant => grant.type === 'role');
    const users = props.grants.filter(grant => grant.type === 'user');
    return (
        <>
            <p className={styles.tab_note}>
                {roles.length} {roles.length === 1 ? 'role' : 'roles'}
                {users.length > 0 ? `, ${users.length} ${users.length === 1 ? 'user' : 'users'} directly` : ', no user directly'}
            </p>
            <ResponsiveTable
                aria-label="Grants"
                columns={[
                    {
                        key: 'grantee', header: 'Grantee', narrow: 'title', render: grant => (
                            <span className={styles.grantee}>
                                <svg width="14px" height="14px" aria-hidden="true" className={styles.grantee_icon}>
                                    <use xlinkHref={`${symbolUrl}#${grant.type === 'user' ? 'person_16' : 'key_16'}`} />
                                </svg>
                                {grant.grantee}
                            </span>
                        ),
                    },
                    { key: 'type', header: 'To', width: '70px', render: grant => grant.type === 'user' ? 'User' : 'Role' },
                    { key: 'privilege', header: 'Privilege', narrow: 'trailing', render: grant => grant.privilege },
                ]}
                rows={[...roles, ...users]}
                rowKey={grant => `${grant.type}:${grant.grantee}`}
            />
        </>
    );
}

/// The vertex and edge tables of a property graph below its diagram
function GraphTables(props: { vertices: GraphVertex[]; edges: GraphEdge[] }): React.ReactElement {
    return (
        <div className={styles.graph}>
            <GraphDiagram vertices={props.vertices} edges={props.edges} />
            <h3 className={styles.tab_heading}>Vertex tables</h3>
            <ResponsiveTable
                aria-label="Vertex tables"
                columns={[
                    { key: 'label', header: 'Label', narrow: 'title', render: vertex => <strong>{vertex.label}</strong> },
                    { key: 'table', header: 'Table', narrow: 'trailing', render: vertex => vertex.table },
                    { key: 'key', header: 'Key', render: vertex => vertex.key.join(', ') },
                    { key: 'properties', header: 'Properties', render: vertex => vertex.properties.join(', ') },
                ]}
                rows={props.vertices}
                rowKey={vertex => vertex.label}
            />
            <h3 className={styles.tab_heading}>Edge tables</h3>
            <ResponsiveTable
                aria-label="Edge tables"
                columns={[
                    { key: 'label', header: 'Label', narrow: 'title', render: edge => <strong>{edge.label}</strong> },
                    { key: 'between', header: 'From → to', narrow: 'trailing', render: edge => `${edge.source.label} → ${edge.destination.label}` },
                    { key: 'table', header: 'Table', render: edge => edge.table },
                    { key: 'properties', header: 'Properties', render: edge => edge.properties.join(', ') },
                ]}
                rows={props.edges}
                rowKey={edge => edge.label}
            />
        </div>
    );
}

/// A query to start from in a workbook: the rows of a table, a match of a graph
function sampleQuery(qualified: string, object: CatalogObject): string {
    if (object.graph != null) {
        const [first, second] = object.graph.edges;
        return `SELECT *\nFROM GRAPH_TABLE (${qualified}\n  MATCH (a IS ${first.source.label})-[IS ${first.label}]->(b IS ${first.destination.label})-[IS ${second.label}]->(c IS ${second.destination.label})\n  COLUMNS (a.${first.source.key[0]}, c.${second.destination.key[0]})\n)\nLIMIT 100`;
    }
    return `SELECT *\nFROM ${qualified}\nLIMIT 100`;
}

/// An object: its facts and the tabs of its details
function ObjectView(props: { location: Location & { object: CatalogObject }; narrow: boolean; onSchema: () => void }): React.ReactElement {
    const { database, schema, object } = props.location;
    const tabs = detailTabs(object);
    const [tab, setTab] = React.useState<DetailTab>(tabs[0]);
    const navigate = useNavigate();
    const openInWorkbook = useOpenInWorkbook();
    const qualified = `${database.name}.${schema.name}.${object.name}`;
    const connection = BYOL_CONNECTIONS.find(candidate => candidate.id === database.connection);
    const indexes = indexesOf(qualified);
    const columnColumns: Column<CatalogColumn>[] = [
        { key: 'name', header: 'Column', narrow: 'title', render: column => column.name },
        { key: 'type', header: 'Type', mono: true, width: '160px', narrow: 'trailing', render: column => column.type },
        { key: 'nullable', header: 'Null', width: '90px', render: column => column.nullable ? 'nullable' : 'not null' },
        { key: 'comment', header: 'Comment', render: column => column.comment || '' },
    ];
    const indexColumns: Column<CatalogIndex>[] = [
        { key: 'name', header: 'Index', narrow: 'title', render: entry => entry.name },
        { key: 'kind', header: 'Kind', width: '80px', render: entry => INDEX_KIND_LABELS[entry.kind] },
        { key: 'columns', header: 'Columns', render: entry => entry.columns.join(', ') },
        { key: 'status', header: 'Status', width: '130px', narrow: 'trailing', render: entry => <IndexStatusLabel index={entry} /> },
    ];
    const store = database.store === 'postgres'
        ? 'Serverless Postgres'
        : database.store === 'lake'
            ? (
                <button type="button" className={styles.link} onClick={() => navigate(`/byol/${connection?.id ?? ''}`)}>
                    {connection?.name ?? database.connection}, {object.format}
                </button>
            )
            : 'Lakehouse';
    const facts: [string, React.ReactNode][] = [
        object.graph != null
            ? ['Elements', `${object.graph.vertices.length} vertex, ${object.graph.edges.length} edge tables`]
            : ['Rows', object.kind === 'view' ? 'Computed on read' : formatCount(object.rows)],
        [database.store === 'lake' ? 'Federated from' : 'Store', store],
        ['Owner', object.owner],
        ['Changed', formatAgo(object.changedAt)],
    ];
    const preview = previewRows(object);
    return (
        <div className={styles.view}>
            <header className={styles.view_header}>
                <ViewTrail
                    narrow={props.narrow}
                    back={{ label: schema.name, onClick: props.onSchema }}
                    trail={<>
                        {database.name}
                        <span aria-hidden="true">›</span>
                        <button type="button" className={styles.link} onClick={props.onSchema}>{schema.name}</button>
                    </>}
                />
                <div className={styles.view_title_row}>
                    <Glyph id={KIND_ICONS[object.kind]} className={styles.view_title_icon} />
                    <h2 className={styles.view_title} title={qualified}>{object.name}</h2>
                    <span className={layouts.chip}>{object.kind}</span>
                    <Button className={styles.view_action} size={ButtonSize.Small} disabled={openInWorkbook == null}
                        onClick={() => openInWorkbook?.(sampleQuery(qualified, object))}>
                        {props.narrow ? 'Query' : 'Query in workbook'}
                    </Button>
                </div>
                <p className={styles.view_comment}>{object.comment}</p>
                <dl className={styles.facts} aria-label="Facts">
                    {facts.map(([label, value]) => (
                        <div key={label} className={styles.fact}>
                            <dt>{label}</dt>
                            <dd>{value}</dd>
                        </div>
                    ))}
                </dl>
            </header>
            <TabBar
                className={styles.view_tabs}
                aria-label="Object details"
                tabs={tabs.map(value => ({
                    key: value,
                    label: value === 'indexes' && indexes.length > 0 ? `${DETAIL_TAB_LABELS[value]} ${indexes.length}` : DETAIL_TAB_LABELS[value],
                    selected: tab === value,
                    onSelect: () => setTab(value),
                }))}
            />
            <div className={styles.view_body} role="tabpanel">
                {tab === 'columns' && <ResponsiveTable aria-label="Columns" columns={columnColumns} rows={object.columns} rowKey={column => column.name} />}
                {tab === 'indexes' && (
                    <ResponsiveTable
                        aria-label="Indexes"
                        columns={indexColumns}
                        rows={indexes}
                        rowKey={entry => entry.name}
                        onRowClick={entry => navigate(`/catalog/indexes/${entry.name}`)}
                        empty={database.store === 'lake' ? 'The lake keeps the files of the table, Database.com reads them without an index' : 'No index on this table'}
                    />
                )}
                {tab === 'preview' && (
                    <div className={styles.preview}>
                        <table aria-label="Preview">
                            <thead><tr>{object.columns.map(column => <th key={column.name}>{column.name}</th>)}</tr></thead>
                            <tbody>
                                {preview.map((row, i) => (
                                    <tr key={i}>{row.map((value, c) => <td key={c} className={value === 'NULL' ? layouts.muted : undefined}>{value}</td>)}</tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {tab === 'grants' && <GrantsTable grants={object.grants} />}
                {tab === 'graph' && object.graph != null && <GraphTables vertices={object.graph.vertices} edges={object.graph.edges} />}
            </div>
        </div>
    );
}

function ObjectsPage(): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const narrow = useNarrow(ref, 840);
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = React.useState('');
    // The URL names an object or a schema. Without, a phone shows the stores and a wide window the default schema.
    const location = findLocation(params.get('object'), true) ?? findLocation(params.get('schema'), false);
    const go = (key: 'object' | 'schema' | null, qualified?: string) => setParams(key == null ? {} : { [key]: qualified! });
    const shown = location ?? (narrow ? null : DEFAULT_SCHEMA);
    const tree = (
        <nav className={styles.nav} aria-label="Databases">
            <div className={styles.search}>
                <TextInput block leadingVisual={SearchIcon} placeholder="Search the catalog" aria-label="Search the catalog"
                    value={search} onChange={event => setSearch(event.target.value)} />
            </div>
            <SchemaTree location={shown} search={search} onSchema={qualified => go('schema', qualified)} onObject={qualified => go('object', qualified)} />
        </nav>
    );
    let view: React.ReactNode = null;
    if (shown?.object != null) {
        const schema = `${shown.database.name}.${shown.schema.name}`;
        view = <ObjectView key={`${schema}.${shown.object.name}`} location={{ ...shown, object: shown.object }} narrow={narrow} onSchema={() => go('schema', schema)} />;
    } else if (shown != null) {
        view = <SchemaView location={shown} search={search} narrow={narrow} onBack={() => go(null)} onObject={qualified => go('object', qualified)} />;
    }
    return (
        <ServicePage
            id="catalog"
            title="Catalog"
            description="The tables, views and graphs of the lakehouse, of Serverless Postgres and of your lakes"
            tabs={useCatalogTabs('objects')}
            fill
        >
            <div ref={ref} className={classNames(styles.catalog, narrow && styles.catalog_narrow)}>
                {narrow && view != null ? <div className={styles.main}>{view}</div> : tree}
                {!narrow && <div className={styles.main}>{view}</div>}
            </div>
        </ServicePage>
    );
}

/// The parts of the catalog: /catalog, /catalog/indexes and /catalog/indexes/<name>
export default function CatalogPage(): React.ReactElement {
    const path = useParams()['*'] ?? '';
    const [part, name] = path.split('/');
    if (part === 'indexes') {
        return name != null && name !== '' ? <IndexDetailPage key={name} name={name} /> : <IndexListPage />;
    }
    return <ObjectsPage />;
}
