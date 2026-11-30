// Catalog: what the account stores. The databases and their schemas, the objects of a schema, and the detail of an
// object with its columns, a preview, its grants and its lineage. Three panes on a wide window, one at a time on a
// phone. A mock with fake data.
import * as React from 'react';
import * as styles from './catalog_page.module.css';
import * as layouts from '../service_layouts.module.css';
import symbolUrl from '@akohn/dashql-svg-symbols';

import { SegmentedControl, SegmentedControlSize } from '@akohn/dashql-react/components/segmented_control';
import { TextInput } from '@akohn/dashql-react/components/text_input';
import { SearchIcon } from '@akohn/dashql-react/components/symbol_icon';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { KeyValueList, ResponsiveTable, ServicePage, useNarrow, type Column } from '../service_page.js';
import { useOpenInWorkbook } from '../open_in_workbook.js';
import {
    CATALOG,
    formatAgo,
    formatBytes,
    formatCount,
    previewRows,
    type CatalogColumn,
    type CatalogObject,
} from '../mock_data.js';

type DetailTab = 'columns' | 'preview' | 'grants' | 'lineage';
const DETAIL_TABS: [DetailTab, string][] = [['columns', 'Columns'], ['preview', 'Preview'], ['grants', 'Grants'], ['lineage', 'Lineage']];

interface Selection {
    database: string;
    schema: string | null;
    object: string | null;
}

/// The databases and their schemas, filtered by the search over all object names
function SchemaTree(props: { selection: Selection; search: string; onSelect: (selection: Selection) => void }): React.ReactElement {
    const search = props.search.trim().toUpperCase();
    return (
        <ul className={styles.tree} aria-label="Databases">
            {CATALOG.map(database => {
                const schemas = database.schemas.filter(schema => search === '' || schema.name.includes(search) || schema.objects.some(object => object.name.includes(search)));
                if (search !== '' && schemas.length === 0) return null;
                return (
                    <li key={database.name}>
                        <div className={styles.tree_database}>
                            <svg width="14px" height="14px" aria-hidden="true" className={styles.tree_icon}><use xlinkHref={`${symbolUrl}#database_16`} /></svg>
                            {database.name}
                        </div>
                        <ul>
                            {schemas.map(schema => {
                                const selected = props.selection.database === database.name && props.selection.schema === schema.name;
                                return (
                                    <li key={schema.name}>
                                        <button
                                            type="button"
                                            className={classNames(styles.tree_schema, selected && styles.tree_selected)}
                                            aria-current={selected ? 'true' : undefined}
                                            onClick={() => props.onSelect({ database: database.name, schema: schema.name, object: null })}
                                        >
                                            <span>{schema.name}</span>
                                            <span className={styles.tree_count}>{schema.objects.length}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </li>
                );
            })}
        </ul>
    );
}


function ObjectDetail(props: { database: string; schema: string; object: CatalogObject }): React.ReactElement {
    const { object } = props;
    const [tab, setTab] = React.useState<DetailTab>('columns');
    const openInWorkbook = useOpenInWorkbook();
    const qualified = `${props.database}.${props.schema}.${object.name}`;
    const columnColumns: Column<CatalogColumn>[] = [
        { key: 'name', header: 'Column', mono: true, narrow: 'title', render: column => column.name },
        { key: 'type', header: 'Type', mono: true, narrow: 'trailing', render: column => column.type },
        { key: 'nullable', header: 'Null', width: '80px', render: column => column.nullable ? 'nullable' : 'not null' },
        { key: 'comment', header: 'Comment', render: column => column.comment || '' },
    ];
    const preview = previewRows(object);
    return (
        <div className={styles.detail}>
            <header className={styles.detail_header}>
                <div className={styles.detail_title}>
                    <span className={layouts.mono}>{qualified}</span>
                    <span className={layouts.chip}>{object.kind}</span>
                </div>
                <p className={layouts.muted}>{object.comment}</p>
                <KeyValueList items={[
                    ['Rows', object.kind === 'view' ? 'Computed on read' : formatCount(object.rows)],
                    ['Size', object.kind === 'view' ? '—' : formatBytes(object.bytes)],
                    ['Owner', object.owner],
                    ['Changed', formatAgo(object.changedAt)],
                ]} />
                <div className={layouts.button_row}>
                    <Button size={ButtonSize.Small} disabled={openInWorkbook == null}
                        onClick={() => openInWorkbook?.(`SELECT *\nFROM ${qualified.toLowerCase()}\nLIMIT 100`)}>
                        Query in workbook
                    </Button>
                </div>
            </header>
            <SegmentedControl className={styles.detail_tabs} aria-label="Object details" size={SegmentedControlSize.Small} onChange={index => setTab(DETAIL_TABS[index][0])}>
                {DETAIL_TABS.map(([value, label]) => <SegmentedControl.Button key={value} selected={tab === value}>{label}</SegmentedControl.Button>)}
            </SegmentedControl>
            <div className={styles.detail_body}>
                {tab === 'columns' && <ResponsiveTable aria-label="Columns" columns={columnColumns} rows={object.columns} rowKey={column => column.name} />}
                {tab === 'preview' && (
                    <div className={styles.preview}>
                        <table>
                            <thead><tr>{object.columns.map(column => <th key={column.name}>{column.name}</th>)}</tr></thead>
                            <tbody>
                                {preview.map((row, i) => (
                                    <tr key={i}>{row.map((value, c) => <td key={c} className={value === 'NULL' ? layouts.muted : undefined}>{value}</td>)}</tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {tab === 'grants' && (
                    <ResponsiveTable
                        aria-label="Grants"
                        columns={[
                            { key: 'role', header: 'Role', narrow: 'title', render: grant => grant.role },
                            { key: 'privilege', header: 'Privilege', narrow: 'trailing', render: grant => grant.privilege },
                        ]}
                        rows={object.grants}
                        rowKey={grant => `${grant.role}:${grant.privilege}`}
                    />
                )}
                {tab === 'lineage' && (
                    <div className={styles.lineage}>
                        <div>
                            <h3 className={layouts.sheet_heading}>Comes from</h3>
                            <ul>{object.lineage.upstream.map(item => <li key={item}>{item}</li>)}</ul>
                        </div>
                        <div className={styles.lineage_self}><span className={layouts.mono}>{object.name}</span></div>
                        <div>
                            <h3 className={layouts.sheet_heading}>Read by</h3>
                            <ul>{object.lineage.readers.map(item => <li key={item}>{item}</li>)}</ul>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

export default function CatalogPage(): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const narrow = useNarrow(ref, 840);
    const [search, setSearch] = React.useState('');
    const [selection, setSelection] = React.useState<Selection>({ database: 'LAKEHOUSE', schema: 'SALES', object: 'ORDERS' });
    // A phone shows one pane at a time and starts at the databases
    const [narrowLevel, setNarrowLevel] = React.useState<'databases' | 'objects' | 'object'>('databases');
    const database = CATALOG.find(candidate => candidate.name === selection.database)!;
    const schema = database.schemas.find(candidate => candidate.name === selection.schema) ?? null;
    const object = schema?.objects.find(candidate => candidate.name === selection.object) ?? null;
    const query = search.trim().toUpperCase();
    const objects = (schema?.objects ?? []).filter(candidate => query === '' || candidate.name.includes(query));
    const objectColumns: Column<CatalogObject>[] = [
        { key: 'name', header: 'Name', mono: true, narrow: 'title', render: candidate => candidate.name },
        { key: 'kind', header: 'Kind', width: '130px', render: candidate => candidate.kind },
        { key: 'rows', header: 'Rows', width: '80px', align: 'end', narrow: 'trailing', render: candidate => candidate.kind === 'view' ? '—' : formatCount(candidate.rows) },
        { key: 'size', header: 'Size', width: '80px', align: 'end', render: candidate => candidate.kind === 'view' ? '—' : formatBytes(candidate.bytes) },
        { key: 'changed', header: 'Changed', width: '90px', render: candidate => formatAgo(candidate.changedAt) },
    ];
    const selectSchema = (next: Selection) => {
        setSelection(next);
        setNarrowLevel('objects');
    };
    const selectObject = (candidate: CatalogObject) => {
        setSelection({ ...selection, object: candidate.name });
        setNarrowLevel('object');
    };
    const tree = <SchemaTree selection={selection} search={search} onSelect={selectSchema} />;
    const list = (
        <ResponsiveTable
            aria-label="Objects"
            columns={objectColumns}
            rows={objects}
            rowKey={candidate => candidate.name}
            selectedKey={selection.object}
            onRowClick={selectObject}
            empty="No object matches the search"
        />
    );
    const detail = object != null && schema != null
        ? <ObjectDetail key={`${database.name}.${schema.name}.${object.name}`} database={database.name} schema={schema.name} object={object} />
        : <div className={styles.empty}>Pick an object to see its columns</div>;
    return (
        <ServicePage
            id="catalog"
            title="Catalog"
            description="The databases, schemas, tables and views of the account"
            fill
        >
            <div ref={ref} className={styles.catalog}>
                <div className={styles.search}>
                    <TextInput block leadingVisual={SearchIcon} placeholder="Search tables and views" aria-label="Search the catalog" value={search} onChange={event => setSearch(event.target.value)} />
                </div>
                {narrow ? (
                    <div className={styles.stack}>
                        {narrowLevel !== 'databases' && (
                            <button type="button" className={styles.stack_back} onClick={() => setNarrowLevel(narrowLevel === 'object' ? 'objects' : 'databases')}>
                                ‹ {narrowLevel === 'object' ? `${database.name}.${schema?.name}` : 'Databases'}
                            </button>
                        )}
                        <div className={styles.stack_pane}>
                            {narrowLevel === 'databases' ? tree : narrowLevel === 'objects' ? list : detail}
                        </div>
                    </div>
                ) : (
                    <div className={styles.panes}>
                        <nav className={styles.pane_tree} aria-label="Schemas">{tree}</nav>
                        <div className={styles.pane_list}>{list}</div>
                        <div className={styles.pane_detail}>{detail}</div>
                    </div>
                )}
            </div>
        </ServicePage>
    );
}
