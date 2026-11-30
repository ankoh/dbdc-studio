// Usage: what the account costs. The credits that the compute pools used per day against the budget, the storage over
// time, and who and what used the most. A mock with fake data.
import * as React from 'react';
import * as styles from '../service_layouts.module.css';

import { useNavigate } from 'react-router-dom';
import { SegmentedControl, SegmentedControlSize } from '@akohn/dashql-react/components/segmented_control';

import { ResponsiveTable, Section, StatTiles, StatusLabel, Toolbar, ServicePage, type Column } from '../service_page.js';
import { LineChart, StackedBarChart, type Series } from '../charts.js';
import {
    BUDGET_ALERTS,
    COMPUTE_POOLS,
    CREDITS_BY_USER,
    HISTORY,
    MOCK_NOW,
    MONTHLY_BUDGET_CREDITS,
    USAGE_DAYS,
    formatBytes,
    formatCredits,
    formatDate,
    type BudgetAlert,
    type HistoryQuery,
} from '../mock_data.js';

type Range = '7d' | '30d' | 'mtd' | 'last_month';
const RANGES: [Range, string][] = [['7d', '7 days'], ['30d', '30 days'], ['mtd', 'Month to date'], ['last_month', 'Last month']];

const SERIES_COLORS = ['var(--series_1)', 'var(--series_2)', 'var(--series_3)', 'var(--series_4)', 'var(--series_5)'];

/// The days of a range, relative to the fixed now of the mock data
function daysOf(range: Range) {
    const now = new Date(MOCK_NOW);
    const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const lastMonthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1);
    switch (range) {
        case '7d': return USAGE_DAYS.slice(-7);
        case '30d': return USAGE_DAYS.slice(-30);
        case 'mtd': return USAGE_DAYS.filter(day => day.day >= monthStart);
        case 'last_month': return USAGE_DAYS.filter(day => day.day >= lastMonthStart && day.day < monthStart);
    }
}

const dayLabel = (time: number) => formatDate(time).slice(5);

export default function UsagePage(): React.ReactElement {
    const navigate = useNavigate();
    const [range, setRange] = React.useState<Range>('30d');
    const days = daysOf(range);
    const credits = days.reduce((sum, day) => sum + day.credits.reduce((a, b) => a + b, 0), 0);
    const monthDays = daysOf('mtd');
    const monthCredits = monthDays.reduce((sum, day) => sum + day.credits.reduce((a, b) => a + b, 0), 0);
    const daysInMonth = 30;
    const projected = monthDays.length === 0 ? 0 : (monthCredits / monthDays.length) * daysInMonth;
    const latest = days[days.length - 1] ?? USAGE_DAYS[USAGE_DAYS.length - 1];
    const storage = latest.storage.active + latest.storage.timeTravel + latest.storage.failsafe;
    const transfer = days.reduce((sum, day) => sum + day.transferGb, 0);
    const budgetShare = monthCredits / MONTHLY_BUDGET_CREDITS;

    const labels = days.map(day => dayLabel(day.day));
    const creditSeries: Series[] = COMPUTE_POOLS.map((pool, p) => ({
        name: pool.name,
        color: SERIES_COLORS[p],
        values: days.map(day => day.credits[p]),
    }));
    const storageSeries: Series[] = [
        { name: 'Active', color: 'var(--series_1)', values: days.map(day => day.storage.active) },
        { name: 'Time travel', color: 'var(--series_2)', values: days.map(day => day.storage.timeTravel) },
        { name: 'Fail-safe', color: 'var(--series_3)', values: days.map(day => day.storage.failsafe) },
    ];

    const topQueries = [...HISTORY].sort((a, b) => b.credits - a.credits).slice(0, 10);
    const queryColumns: Column<HistoryQuery>[] = [
        { key: 'sql', header: 'Query', render: query => query.sql.split('\n')[0], narrow: 'title', mono: true },
        { key: 'user', header: 'User', render: query => query.user, width: '120px' },
        { key: 'compute', header: 'Compute', render: query => query.compute, width: '130px' },
        { key: 'credits', header: 'Credits', render: query => formatCredits(query.credits), align: 'end', width: '80px', narrow: 'trailing' },
    ];
    const userColumns: Column<(typeof CREDITS_BY_USER)[number]>[] = [
        { key: 'user', header: 'User', render: row => row.user, narrow: 'title' },
        { key: 'role', header: 'Default role', render: row => row.role },
        {
            key: 'share', header: 'Share', width: '120px', render: row => (
                <span className={styles.share_bar} aria-hidden="true">
                    <span style={{ width: `${(row.credits / CREDITS_BY_USER[0].credits) * 100}%` }} />
                </span>
            ), narrow: 'hidden',
        },
        { key: 'credits', header: 'Credits', render: row => formatCredits(row.credits), align: 'end', width: '80px', narrow: 'trailing' },
    ];
    const alertColumns: Column<BudgetAlert>[] = [
        { key: 'name', header: 'Alert', render: alert => alert.name, narrow: 'title' },
        { key: 'scope', header: 'Scope', render: alert => alert.scope },
        { key: 'threshold', header: 'Threshold', render: alert => alert.threshold },
        { key: 'recipients', header: 'Recipients', render: alert => alert.recipients },
        {
            key: 'state', header: 'State', width: '110px', narrow: 'trailing', render: alert => (
                <StatusLabel
                    status={alert.state === 'triggered' ? 'warning' : alert.state === 'ok' ? 'good' : 'neutral'}
                    label={alert.state === 'triggered' ? 'Triggered' : alert.state === 'ok' ? 'OK' : 'Muted'}
                />
            ),
        },
    ];

    return (
        <ServicePage
            id="usage"
            title="Usage"
            description="The credits of the compute pools, the storage and the data transfer of the account acme-analytics"
        >
            <Toolbar>
                <SegmentedControl aria-label="Range" size={SegmentedControlSize.Small} onChange={index => setRange(RANGES[index][0])}>
                    {RANGES.map(([value, label]) => (
                        <SegmentedControl.Button key={value} selected={range === value}>{label}</SegmentedControl.Button>
                    ))}
                </SegmentedControl>
            </Toolbar>
            <StatTiles tiles={[
                { label: 'Credits', value: formatCredits(credits), detail: `${days.length} days` },
                {
                    label: 'Budget this month', value: `${Math.round(budgetShare * 100)}%`,
                    detail: `${formatCredits(monthCredits)} of ${MONTHLY_BUDGET_CREDITS.toLocaleString('en-US')}`,
                    status: budgetShare > 0.8 ? 'warning' : 'good',
                },
                {
                    label: 'Projected month end', value: formatCredits(projected),
                    detail: projected > MONTHLY_BUDGET_CREDITS ? 'Over budget' : 'Within budget',
                    status: projected > MONTHLY_BUDGET_CREDITS ? 'critical' : 'good',
                },
                { label: 'Storage', value: `${storage.toFixed(1)} TB`, detail: `${latest.storage.active.toFixed(1)} TB active` },
                { label: 'Data transfer', value: formatBytes(transfer * 1024 ** 3), detail: 'Out of the region' },
            ]} />
            <Section title="Credits per day by compute pool">
                <StackedBarChart
                    labels={labels}
                    series={creditSeries}
                    formatValue={formatCredits}
                    threshold={{ label: 'Daily budget', value: MONTHLY_BUDGET_CREDITS / daysInMonth }}
                    aria-label="Credits per day by compute pool"
                />
            </Section>
            <Section title="Storage">
                <LineChart
                    labels={labels}
                    series={storageSeries}
                    stacked
                    formatValue={value => `${value.toFixed(value >= 10 ? 0 : 1)} TB`}
                    aria-label="Storage over time"
                />
            </Section>
            <div className={styles.columns}>
                <Section title="Top queries by credits" flush>
                    <ResponsiveTable
                        aria-label="Top queries by credits"
                        columns={queryColumns}
                        rows={topQueries}
                        rowKey={query => query.id}
                        onRowClick={query => navigate(`/history?query=${encodeURIComponent(query.id)}`)}
                    />
                </Section>
                <Section title="Credits by user" flush>
                    <ResponsiveTable aria-label="Credits by user" columns={userColumns} rows={CREDITS_BY_USER} rowKey={row => row.user} />
                </Section>
            </div>
            <Section title="Budget alerts" flush>
                <ResponsiveTable aria-label="Budget alerts" columns={alertColumns} rows={BUDGET_ALERTS} rowKey={alert => alert.name} />
            </Section>
        </ServicePage>
    );
}
