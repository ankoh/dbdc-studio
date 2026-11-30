// History: the queries that ran on the account, filtered by time, user, compute, status and statement, and searched by
// their SQL. A query opens in a sheet with its SQL, its timing and its error. A mock with fake data.
import * as React from 'react';
import * as styles from '../service_layouts.module.css';

import { useSearchParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { Sheet } from '@akohn/dashql-react/components/sheet';
import { TextInput } from '@akohn/dashql-react/components/text_input';
import { SearchIcon } from '@akohn/dashql-react/components/symbol_icon';
import { COMPACT_WIDTH_QUERY, useMediaQuery } from '@akohn/dashql-react/dom/media_query';

import { KeyValueList, ResponsiveTable, Section, Select, ServicePage, StatusDot, StatusLabel, Toolbar, type Column, type Status } from '../service_page.js';
import { PhaseBar } from '../charts.js';
import { useOpenInWorkbook } from '../open_in_workbook.js';
import {
    COMPUTE_POOLS,
    HISTORY,
    MOCK_NOW,
    USERS,
    formatBytes,
    formatCount,
    formatCredits,
    formatDateTime,
    formatDuration,
    formatTime,
    type HistoryQuery,
    type QueryStatus,
    type StatementType,
} from '../mock_data.js';

type TimeRange = '1h' | '24h' | '7d';
const TIME_RANGES: [TimeRange, string][] = [['1h', 'Last hour'], ['24h', 'Last 24 hours'], ['7d', 'Last 7 days']];
const RANGE_MS: Record<TimeRange, number> = { '1h': 3_600_000, '24h': 86_400_000, '7d': 7 * 86_400_000 };

interface Filters {
    range: TimeRange;
    user: string;
    compute: string;
    status: QueryStatus | 'all';
    type: StatementType | 'all';
    text: string;
}

const NO_FILTERS: Filters = { range: '24h', user: 'all', compute: 'all', status: 'all', type: 'all', text: '' };

const STATUS: Record<QueryStatus, [Status, string]> = {
    succeeded: ['good', 'Succeeded'],
    failed: ['critical', 'Failed'],
    running: ['running', 'Running'],
    queued: ['neutral', 'Queued'],
};

const PHASE_COLORS = { queued: 'var(--color_neutral_emphasis)', compiling: 'var(--series_2)', executing: 'var(--series_1)' };

const durationOf = (query: HistoryQuery) => query.queuedMs + query.compileMs + query.executeMs;

function applyFilters(queries: HistoryQuery[], filters: Filters): HistoryQuery[] {
    const since = MOCK_NOW - RANGE_MS[filters.range];
    const text = filters.text.trim().toLowerCase();
    return queries.filter(query => query.startedAt >= since
        && (filters.user === 'all' || query.user === filters.user)
        && (filters.compute === 'all' || query.compute === filters.compute)
        && (filters.status === 'all' || query.status === filters.status)
        && (filters.type === 'all' || query.statementType === filters.type)
        && (text === '' || query.sql.toLowerCase().includes(text) || query.id.includes(text)));
}

/// The filters other than the time range and the search that differ from none
function activeFilterCount(filters: Filters): number {
    return [filters.user !== 'all', filters.compute !== 'all', filters.status !== 'all', filters.type !== 'all'].filter(Boolean).length;
}

function FilterControls(props: { filters: Filters; onChange: (filters: Filters) => void }): React.ReactElement {
    const { filters, onChange } = props;
    return (
        <>
            <Select label="Time" value={filters.range} options={TIME_RANGES} onChange={range => onChange({ ...filters, range })} />
            <Select label="User" value={filters.user} options={[['all', 'All users'], ...USERS.map(user => [user.name, user.name] as [string, string])]} onChange={user => onChange({ ...filters, user })} />
            <Select label="Compute" value={filters.compute} options={[['all', 'All compute'], ...COMPUTE_POOLS.map(pool => [pool.name, pool.name] as [string, string])]} onChange={compute => onChange({ ...filters, compute })} />
            <Select<QueryStatus | 'all'> label="Status" value={filters.status} options={[['all', 'All'], ['succeeded', 'Succeeded'], ['failed', 'Failed'], ['running', 'Running'], ['queued', 'Queued']]} onChange={status => onChange({ ...filters, status })} />
            <Select<StatementType | 'all'> label="Statement" value={filters.type} options={[['all', 'All'], 'SELECT', 'INSERT', 'MERGE', 'CREATE', 'COPY', 'DELETE']} onChange={type => onChange({ ...filters, type })} />
        </>
    );
}

function QueryDetail(props: { query: HistoryQuery; onClose: () => void }): React.ReactElement {
    const { query } = props;
    const openInWorkbook = useOpenInWorkbook();
    const [status, label] = STATUS[query.status];
    return (
        <Sheet title={`Query ${query.id.slice(0, 13)}…`} onClose={props.onClose} data-testid="history-query-detail">
            <div className={styles.sheet_body}>
                <div className={styles.button_row}>
                    <StatusLabel status={status} label={label} />
                    <span className={styles.spacer} />
                    <Button size={ButtonSize.Small} onClick={() => void navigator.clipboard?.writeText(query.sql)}>Copy SQL</Button>
                    <Button size={ButtonSize.Small} variant={ButtonVariant.Primary} disabled={openInWorkbook == null}
                        onClick={() => openInWorkbook?.(query.sql)}>
                        Open in workbook
                    </Button>
                </div>
                {query.error != null && <div className={styles.error_box} role="alert">{query.error}</div>}
                <pre className={styles.sql}>{query.sql}</pre>
                <div>
                    <h3 className={styles.sheet_heading}>Timing</h3>
                    <PhaseBar max={durationOf(query)} phases={[
                        { name: 'Queued', value: query.queuedMs, color: PHASE_COLORS.queued },
                        { name: 'Compiling', value: query.compileMs, color: PHASE_COLORS.compiling },
                        { name: 'Executing', value: query.executeMs, color: PHASE_COLORS.executing },
                    ]} />
                </div>
                <KeyValueList items={[
                    ['Started', formatDateTime(query.startedAt)],
                    ['Duration', formatDuration(durationOf(query))],
                    ['Queued', formatDuration(query.queuedMs)],
                    ['Compiling', formatDuration(query.compileMs)],
                    ['Executing', formatDuration(query.executeMs)],
                    ['User', query.user],
                    ['Compute', query.compute],
                    ['Statement', query.statementType],
                    ['Rows', formatCount(query.rows)],
                    ['Scanned', formatBytes(query.bytesScanned)],
                    ['Spilled', query.bytesSpilled > 0 ? formatBytes(query.bytesSpilled) : 'Nothing'],
                    ['Credits', formatCredits(query.credits)],
                    ['Query id', <span key="id" className={styles.mono}>{query.id}</span>],
                ]} />
                <div className={styles.muted}>
                    The operator profile of the query will show here once the service records it.
                </div>
            </div>
        </Sheet>
    );
}

export default function HistoryPage(): React.ReactElement {
    const compact = useMediaQuery(COMPACT_WIDTH_QUERY);
    const [searchParams, setSearchParams] = useSearchParams();
    const [filters, setFilters] = React.useState<Filters>(NO_FILTERS);
    const [filtersOpen, setFiltersOpen] = React.useState(false);
    // The open query is part of the URL, Usage links to it
    const openId = searchParams.get('query');
    const openQuery = openId == null ? null : HISTORY.find(query => query.id === openId) ?? null;
    const setOpen = (query: HistoryQuery | null) => setSearchParams(query == null ? {} : { query: query.id }, { replace: true });
    // A query that Usage links to shows also outside of the time range
    const queries = applyFilters(HISTORY, filters);
    const maxDuration = Math.max(...queries.map(durationOf), 1);
    const filterCount = activeFilterCount(filters);

    const columns: Column<HistoryQuery>[] = [
        {
            key: 'status', header: 'Status', width: '110px', narrow: 'title',
            render: query => compact
                ? <span title={STATUS[query.status][1]} aria-label={STATUS[query.status][1]}><StatusDot status={STATUS[query.status][0]} /></span>
                : <StatusLabel status={STATUS[query.status][0]} label={STATUS[query.status][1]} />,
        },
        { key: 'sql', header: 'SQL', render: query => query.sql.replace(/\s+/g, ' '), mono: true, narrow: 'title' },
        { key: 'started', header: 'Started', width: '80px', render: query => formatTime(query.startedAt), narrow: 'trailing' },
        {
            key: 'duration', header: 'Duration', width: '160px', narrow: 'detail', render: query => (
                <span className={styles.duration_cell}>
                    <span className={styles.duration_bar}>
                        <PhaseBar max={maxDuration} phases={[
                            { name: 'Queued', value: query.queuedMs, color: PHASE_COLORS.queued },
                            { name: 'Compiling', value: query.compileMs, color: PHASE_COLORS.compiling },
                            { name: 'Executing', value: query.executeMs, color: PHASE_COLORS.executing },
                        ]} />
                    </span>
                    {formatDuration(durationOf(query))}
                </span>
            ),
        },
        { key: 'user', header: 'User', width: '110px', render: query => query.user },
        { key: 'compute', header: 'Compute', width: '130px', render: query => query.compute },
        { key: 'rows', header: 'Rows', width: '70px', align: 'end', render: query => formatCount(query.rows), narrow: 'hidden' },
        { key: 'scanned', header: 'Scanned', width: '80px', align: 'end', render: query => formatBytes(query.bytesScanned), narrow: 'hidden' },
    ];

    return (
        <ServicePage
            id="history"
            title="Query History"
            description="Every statement of the account with its timing, its result and its cost"
            actions={filters === NO_FILTERS ? undefined : <Button size={ButtonSize.Small} onClick={() => setFilters(NO_FILTERS)}>Reset filters</Button>}
        >
            <Toolbar>
                <TextInput
                    className={styles.search}
                    leadingVisual={SearchIcon}
                    placeholder="Search the SQL or a query id"
                    aria-label="Search the queries"
                    value={filters.text}
                    onChange={event => setFilters({ ...filters, text: event.target.value })}
                />
                {compact ? (
                    <Button size={ButtonSize.Medium} onClick={() => setFiltersOpen(true)} data-testid="history-filters">
                        Filters{filterCount > 0 && <span className={styles.filter_button_count}>{filterCount}</span>}
                    </Button>
                ) : (
                    <FilterControls filters={filters} onChange={setFilters} />
                )}
            </Toolbar>
            <Section title={`${queries.length} queries`} flush>
                <ResponsiveTable
                    aria-label="Queries"
                    columns={columns}
                    rows={queries}
                    rowKey={query => query.id}
                    onRowClick={setOpen}
                    selectedKey={openId}
                    empty="No query matches the filters"
                />
            </Section>
            {filtersOpen && (
                <Sheet title="Filters" onClose={() => setFiltersOpen(false)}>
                    <div className={styles.sheet_body}>
                        <div className={styles.form}>
                            <FilterControls filters={filters} onChange={setFilters} />
                        </div>
                        <Button variant={ButtonVariant.Primary} onClick={() => setFiltersOpen(false)}>Show {queries.length} queries</Button>
                    </div>
                </Sheet>
            )}
            {openQuery != null && <QueryDetail query={openQuery} onClose={() => setOpen(null)} />}
        </ServicePage>
    );
}
