// The indexes of the catalog: B-tree indexes of the OLTP tables and the lakehouse, keyword indexes for full-text
// search and vector indexes for similarity search. The list shows what every index costs and whether it is used, as
// pg_stat_user_indexes does; the detail of an index shows its build, its definition, and what its kind adds: the
// fields and the top terms of a keyword index (as Elasticsearch shows an index), the embedding, the HNSW graph and
// the measured recall of a vector index (as Pinecone shows an index). A mock with fake data.
import * as React from 'react';
import * as styles from './index_pages.module.css';
import * as layouts from '../service_layouts.module.css';

import { useNavigate } from 'react-router-dom';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';
import { TextInput } from '@akohn/dashql-react/components/text_input';
import { SearchIcon } from '@akohn/dashql-react/components/symbol_icon';

import { KeyValueList, ResponsiveTable, Section, Select, ServicePage, StatTiles, StatusLabel, Toolbar, type Column } from '../service_page.js';
import { BarList, ProgressBar, Sparkline, StackedBarChart } from '../charts.js';
import { DAY, MOCK_NOW, formatBytes, formatCount, formatDate } from '../mock_data.js';
import { useCatalogTabs } from './catalog_tabs.js';
import { INDEXES, INDEX_KIND_LABELS, indexDefinition, type CatalogIndex, type IndexKind } from './catalog_data.js';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/// The state of an index with an icon: ready, building with its progress, behind with the rows that wait
export function IndexStatusLabel(props: { index: CatalogIndex }): React.ReactElement {
    const { index } = props;
    if (index.status === 'building') return <StatusLabel status="running" label={`Building, ${Math.round(index.progress * 100)}%`} />;
    if (index.status === 'behind') return <StatusLabel status="warning" label={`${formatCount(index.pendingRows)} rows behind`} />;
    return <StatusLabel status="good" label="Ready" />;
}

/// The scans of the last 14 days: the bars and their total, an index without a scan says that it is unused
function ScansCell(props: { index: CatalogIndex }): React.ReactElement {
    const total = sum(props.index.scans);
    if (total === 0) return <span className={styles.unused}>Unused</span>;
    return (
        <span className={styles.scans}>
            <Sparkline values={props.index.scans} title={`${formatCount(total)} scans in 14 days`} />
            <span>{formatCount(total)}</span>
        </span>
    );
}

/// The parts of the catalog when it shows an index or the list of them
function IndexServicePage(props: { title: string; description: string; back?: () => void; actions?: React.ReactNode; children: React.ReactNode }): React.ReactElement {
    return (
        <ServicePage
            id="catalog"
            title={props.title}
            description={props.description}
            back={props.back == null ? undefined : { label: 'Indexes', onClick: props.back }}
            actions={props.actions}
            tabs={useCatalogTabs('indexes')}
        >
            {props.children}
        </ServicePage>
    );
}

export function IndexListPage(): React.ReactElement {
    const navigate = useNavigate();
    const [kind, setKind] = React.useState<IndexKind | 'all'>('all');
    const [search, setSearch] = React.useState('');
    const query = search.trim().toLowerCase();
    const rows = INDEXES.filter(entry => (kind === 'all' || entry.kind === kind) && (query === '' || entry.name.includes(query) || entry.object.includes(query)));
    const count = (of: IndexKind) => INDEXES.filter(entry => entry.kind === of).length;
    const building = INDEXES.filter(entry => entry.status === 'building');
    const behind = INDEXES.filter(entry => entry.status === 'behind');
    const unused = INDEXES.filter(entry => sum(entry.scans) === 0);
    const columns: Column<CatalogIndex>[] = [
        { key: 'name', header: 'Index', narrow: 'title', render: entry => <span className={styles.name}>{entry.name}</span> },
        { key: 'kind', header: 'Kind', width: '80px', render: entry => <span className={layouts.chip}>{INDEX_KIND_LABELS[entry.kind]}</span> },
        { key: 'table', header: 'Table', render: entry => entry.object },
        { key: 'columns', header: 'Columns', narrow: 'hidden', render: entry => entry.columns.join(', ') },
        { key: 'status', header: 'Status', width: '140px', narrow: 'trailing', render: entry => <IndexStatusLabel index={entry} /> },
        { key: 'scans', header: 'Scans, 14 days', width: '130px', narrow: 'hidden', render: entry => <ScansCell index={entry} /> },
        { key: 'size', header: 'Size', width: '80px', align: 'end', render: entry => formatBytes(entry.bytes) },
    ];
    return (
        <IndexServicePage title="Catalog" description="The B-tree, keyword and vector indexes of the tables, what they cost and how much they are used">
            <StatTiles tiles={[
                { label: 'Indexes', value: String(INDEXES.length), detail: `${count('btree')} B-tree, ${count('keyword')} keyword, ${count('vector')} vector` },
                {
                    label: 'Building', value: String(building.length),
                    detail: building.map(entry => `${entry.name} at ${Math.round(entry.progress * 100)}%`).join(', ') || 'None',
                    status: building.length > 0 ? 'running' : undefined,
                },
                {
                    label: 'Behind their table', value: String(behind.length),
                    detail: behind.map(entry => `${entry.name}, ${formatCount(entry.pendingRows)} rows`).join(', ') || 'All up to date',
                    status: behind.length > 0 ? 'warning' : undefined,
                },
                { label: 'Unused, 14 days', value: String(unused.length), detail: unused.length > 0 ? 'They cost writes and serve no reads' : 'Every index is used' },
            ]} />
            <Toolbar>
                <TextInput className={layouts.search} leadingVisual={SearchIcon} placeholder="Search indexes and tables" aria-label="Search the indexes" value={search} onChange={event => setSearch(event.target.value)} />
                <Select<IndexKind | 'all'> label="Kind" value={kind} options={[['all', 'All'], ['btree', 'B-tree'], ['keyword', 'Keyword'], ['vector', 'Vector']]} onChange={setKind} />
            </Toolbar>
            <Section title={`${rows.length} indexes`} flush>
                <ResponsiveTable
                    aria-label="Indexes"
                    columns={columns}
                    rows={rows}
                    rowKey={entry => entry.name}
                    onRowClick={entry => navigate(`/catalog/indexes/${entry.name}`)}
                    empty="No index matches"
                />
            </Section>
        </IndexServicePage>
    );
}

/// The build of an index that is not ready: its progress, what searches see until it is done
function BuildSection(props: { index: CatalogIndex; rows: number }): React.ReactElement | null {
    const { index } = props;
    if (index.status === 'ready') return null;
    const building = index.status === 'building';
    return (
        <Section title={building ? 'Build' : 'Catching up'} data-testid="index-build">
            <div className={styles.build}>
                <div className={styles.build_figure}>
                    <strong>{(index.progress * 100).toFixed(building ? 0 : 1)}%</strong>
                    <span className={layouts.muted}>
                        {building
                            ? `of the rows, ${formatCount(index.entries)} of ${formatCount(props.rows)}`
                            : `of the rows, ${formatCount(index.pendingRows)} new rows wait`}
                    </span>
                </div>
                <ProgressBar value={index.progress} label={building ? 'Build of the index' : 'Rows in the index'} />
                <p className={styles.build_note}>
                    {building
                        ? 'Searches use the index for the rows in it and scan the rest. The build is done in about 40 min.'
                        : 'Searches miss the new rows until the index has them, in about 4 min.'}
                </p>
            </div>
        </Section>
    );
}

function KindSections(props: { index: CatalogIndex }): React.ReactElement | null {
    const { index } = props;
    if (index.keyword != null) {
        const keyword = index.keyword;
        return (
            <div className={layouts.columns}>
                <Section title="Fields and their boosts">
                    <BarList aria-label="Fields" items={keyword.fields.map(field => ({ label: field.column, value: field.boost }))} formatValue={value => `× ${value}`} />
                    <p className={styles.note}>A match in a field with a higher boost ranks a document higher.</p>
                </Section>
                <Section title="Top terms">
                    <BarList mono aria-label="Top terms" items={keyword.topTerms.map(term => ({ label: term.term, value: term.documents }))} formatValue={formatCount} />
                    <p className={styles.note}>The terms by the documents that contain them.</p>
                </Section>
            </div>
        );
    }
    if (index.vector != null) {
        const vector = index.vector;
        return (
            <div className={layouts.columns}>
                <Section title="Search quality">
                    <div className={styles.quality}>
                        <div className={styles.build_figure}>
                            <strong>{(vector.recall * 100).toFixed(1)}%</strong>
                            <span className={layouts.muted}>recall at 10, measured on 1,000 sampled queries</span>
                        </div>
                        <ProgressBar value={vector.recall} label="Recall at 10" />
                        <KeyValueList items={[
                            ['Latency', `${vector.latencyP50} ms median, ${vector.latencyP95} ms at p95`],
                            ['ef_search', `${vector.efSearch}, higher finds more and takes longer`],
                        ]} />
                    </div>
                </Section>
                <Section title="Layers of the HNSW graph">
                    <BarList aria-label="Nodes per layer" items={vector.layers.map((nodes, layer) => ({ label: `Layer ${layer}`, value: nodes }))} formatValue={formatCount} />
                    <p className={styles.note}>Every layer holds about 1/{vector.m} of the nodes of the layer below, a search starts at the top.</p>
                </Section>
            </div>
        );
    }
    if (sum(index.scans) === 0) {
        return (
            <div className={styles.unused_box} data-testid="index-unused">
                No scan in 14 days. The index costs a write for every change of {index.object} and {formatBytes(index.bytes)}, and no
                query reads it.
            </div>
        );
    }
    return null;
}

/// The definition of an index, by its kind
function definitionItems(index: CatalogIndex): [string, React.ReactNode][] {
    const common: [string, React.ReactNode][] = [
        ['Table', index.object],
        ['Columns', index.columns.join(', ')],
    ];
    if (index.btree != null) {
        return [
            ...common,
            ['Unique', index.btree.primaryKey ? 'Yes, the primary key' : index.btree.unique ? 'Yes' : 'No'],
            ['Depth', `${index.btree.depth} levels`],
            ['Created', formatDate(index.createdAt)],
        ];
    }
    if (index.keyword != null) {
        return [
            ...common,
            ['Analyzer', index.keyword.analyzer],
            ['Ranking', index.keyword.ranking],
            ['Unique terms', formatCount(index.keyword.terms)],
            ['Tokens per document', `${index.keyword.avgTokens} on average`],
            ...(index.keyword.synonyms > 0 ? [['Synonyms', formatCount(index.keyword.synonyms)] as [string, string]] : []),
        ];
    }
    const vector = index.vector!;
    return [
        ...common,
        ['Embedding', `${vector.model} of ${vector.source}`],
        ['Dimensions', String(vector.dimensions)],
        ['Distance', vector.metric],
        ['Algorithm', `${vector.algorithm}, m ${vector.m}, ef_construction ${vector.efConstruction}`],
        ['Quantization', vector.quantization],
    ];
}

const ENTRIES_LABEL: Record<IndexKind, string> = { btree: 'Entries', keyword: 'Documents', vector: 'Vectors' };

export function IndexDetailPage(props: { name: string }): React.ReactElement {
    const navigate = useNavigate();
    const index = INDEXES.find(candidate => candidate.name === props.name);
    if (index == null) {
        return (
            <IndexServicePage title="Catalog" description="The index does not exist" back={() => navigate('/catalog/indexes')}>
                <div className={layouts.muted}>No index {props.name}</div>
            </IndexServicePage>
        );
    }
    const rows = index.progress > 0 ? Math.round(index.entries / index.progress) : 0;
    const total = sum(index.scans);
    const today = Math.floor(MOCK_NOW / DAY) * DAY;
    // The days of the 14 that the index existed on
    const days = Math.min(14, Math.ceil((MOCK_NOW - index.createdAt) / DAY));
    return (
        <IndexServicePage
            title={index.name}
            description={`${INDEX_KIND_LABELS[index.kind]} index on ${index.object}`}
            back={() => navigate('/catalog/indexes')}
            actions={(
                <Button size={ButtonSize.Small} onClick={() => navigate(`/catalog?object=${encodeURIComponent(index.object)}`)}>Open table</Button>
            )}
        >
            <StatTiles tiles={[
                {
                    label: 'Status',
                    value: index.status === 'ready' ? 'Ready' : index.status === 'building' ? 'Building' : 'Behind',
                    detail: index.status === 'ready' ? 'Up to date with the table' : index.status === 'building' ? `${Math.round(index.progress * 100)}% of the rows` : `${formatCount(index.pendingRows)} rows wait`,
                    status: index.status === 'ready' ? 'good' : index.status === 'building' ? 'running' : 'warning',
                },
                { label: ENTRIES_LABEL[index.kind], value: formatCount(index.entries), detail: `of ${formatCount(rows)} rows` },
                { label: 'Size', value: formatBytes(index.bytes), detail: `${formatBytes(index.entries > 0 ? index.bytes / index.entries : 0)} per entry` },
                { label: 'Scans, 14 days', value: formatCount(total), detail: total === 0 ? 'Unused' : days < 14 ? `${formatCount(total / days)} per day since ${formatDate(index.createdAt).slice(5)}` : `${formatCount(total / 14)} per day` },
            ]} />
            <BuildSection index={index} rows={rows} />
            <KindSections index={index} />
            <div className={layouts.columns}>
                <Section title="Definition">
                    <div className={styles.definition}>
                        <KeyValueList items={definitionItems(index)} />
                        <pre className={layouts.sql}>{indexDefinition(index)}</pre>
                    </div>
                </Section>
                <Section title="Scans per day">
                    <StackedBarChart
                        labels={index.scans.map((_, i) => formatDate(today - (13 - i) * DAY).slice(5))}
                        series={[{ name: 'Scans', color: 'var(--series_1)', values: index.scans }]}
                        formatValue={formatCount}
                        height={180}
                        aria-label={`Scans of ${index.name} per day of the last 14 days`}
                    />
                </Section>
            </div>
        </IndexServicePage>
    );
}
