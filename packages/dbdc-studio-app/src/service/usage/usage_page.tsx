// Usage: the instance seconds of the signed-in user. Database.com is serverless, a user may use a limit of instance
// seconds per window of five hours; the seconds of the queries that the edge answers are free. The page shows the open
// window against its limit, the windows of the last 7 days and the days of the last 30, and what used the open window:
// the apps and the queries. A mock with fake data.
import * as React from 'react';
import * as styles from '../service_layouts.module.css';

import { useNavigate } from 'react-router-dom';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';

import { ResponsiveTable, Section, StatTiles, ServicePage, type Column } from '../service_page.js';
import { LineChart, type Series } from '../charts.js';
import { WindowMeter, WindowMeterList, type MeterListRow } from './window_meter.js';
import {
    APPS,
    CURRENT_USER,
    CURRENT_WINDOW,
    HISTORY,
    MOCK_NOW,
    USAGE_DAYS,
    USAGE_WINDOWS,
    WINDOW_HOURS,
    WINDOW_LIMIT,
    appOf,
    formatDate,
    formatDuration,
    formatInstanceSeconds,
    formatInstanceSecondsShort,
    formatTime,
    type ClientApp,
    type HistoryQuery,
    type UsageWindow,
} from '../mock_data.js';

const DAY = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const hourMinute = (time: number) => formatTime(time).slice(0, 5);
const windowLabel = (start: number) => `${WEEKDAYS[new Date(start).getUTCDay()]} ${hourMinute(start)}`;

/// The rows of the windows, newest first: a window with queries is a row, a run of idle windows one row with its range
function windowRows(windows: UsageWindow[]): MeterListRow[] {
    const rows: MeterListRow[] = [];
    for (const w of [...windows].reverse()) {
        const idle = w.counted + w.edge === 0;
        const last = rows[rows.length - 1];
        if (idle && last?.idle) {
            // The run reaches back to the start of this window
            last.label = `${windowLabel(w.start)}–${last.label.split('–')[1]}`;
            last.key = String(w.start);
            continue;
        }
        rows.push({
            key: String(w.start),
            label: `${windowLabel(w.start)}–${hourMinute(w.end)}`,
            note: w.end > MOCK_NOW ? 'Open' : undefined,
            counted: w.counted,
            edge: w.edge,
            idle,
        });
    }
    return rows;
}

interface AppUsage {
    app: ClientApp;
    counted: number;
    edge: number;
    queries: number;
}

/// The window of the current time, the queries of the user in it by app
function usageByApp(queries: HistoryQuery[]): AppUsage[] {
    return APPS.map(app => {
        const ofApp = queries.filter(query => query.app === app.id);
        return {
            app,
            counted: ofApp.filter(query => !query.edge).reduce((sum, query) => sum + query.instanceSeconds, 0),
            edge: ofApp.filter(query => query.edge).reduce((sum, query) => sum + query.instanceSeconds, 0),
            queries: ofApp.length,
        };
    }).filter(row => row.queries > 0).sort((a, b) => b.counted - a.counted);
}

export default function UsagePage(): React.ReactElement {
    const navigate = useNavigate();
    const openWindow = CURRENT_WINDOW;
    const windowQueries = openWindow == null ? [] : HISTORY.filter(query => query.windowStart === openWindow.start);
    const byApp = usageByApp(windowQueries);
    const topQueries = windowQueries.filter(query => !query.edge).sort((a, b) => b.instanceSeconds - a.instanceSeconds).slice(0, 8);

    const weekWindows = USAGE_WINDOWS.filter(w => w.start >= MOCK_NOW - 7 * DAY);
    const weekCounted = weekWindows.reduce((sum, w) => sum + w.counted, 0);
    const weekEdge = weekWindows.reduce((sum, w) => sum + w.edge, 0);
    const atLimit = weekWindows.filter(w => w.counted >= WINDOW_LIMIT).length;

    const daySeries: Series[] = [
        { name: 'Counted', color: 'var(--series_counted)', values: USAGE_DAYS.map(day => day.counted) },
        { name: 'Edge, free', color: 'var(--series_edge)', values: USAGE_DAYS.map(day => day.edge) },
    ];

    const appColumns: Column<AppUsage>[] = [
        { key: 'app', header: 'App', render: row => row.app.name, narrow: 'title' },
        { key: 'queries', header: 'Queries', render: row => row.queries.toLocaleString('en-US'), align: 'end', width: '80px' },
        {
            key: 'share', header: 'Share of the limit', width: '140px', render: row => (
                <span className={styles.share_bar} aria-hidden="true">
                    <span style={{ width: `${Math.min(1, row.counted / WINDOW_LIMIT) * 100}%` }} />
                </span>
            ), narrow: 'hidden',
        },
        { key: 'counted', header: 'Counted', render: row => formatInstanceSeconds(row.counted), align: 'end', width: '100px', narrow: 'trailing' },
        { key: 'edge', header: 'Edge, free', render: row => formatInstanceSeconds(row.edge), align: 'end', width: '100px' },
    ];
    const queryColumns: Column<HistoryQuery>[] = [
        { key: 'sql', header: 'Query', render: query => query.sql.split('\n')[0], narrow: 'title', mono: true },
        { key: 'app', header: 'App', render: query => appOf(query.app).name, width: '150px' },
        { key: 'seconds', header: 'Instance s', render: query => formatInstanceSeconds(query.instanceSeconds), align: 'end', width: '100px', narrow: 'trailing' },
    ];

    return (
        <ServicePage
            id="usage"
            title="My usage"
            description={`Your own instance seconds, ${CURRENT_USER.name}, through all your apps. Not the usage of the account: every user has a limit of their own of ${WINDOW_LIMIT.toLocaleString('en-US')} per window of ${WINDOW_HOURS} hours, the seconds at the edge are free.`}
            actions={<Button size={ButtonSize.Small} onClick={() => navigate('/account-usage')}>Account usage</Button>}
        >
            <Section
                title="Your current window"
                actions={openWindow == null ? undefined : (
                    <span className={styles.muted}>
                        {hourMinute(openWindow.start)} to {hourMinute(openWindow.end)}, resets in {formatDuration(openWindow.end - MOCK_NOW)}
                    </span>
                )}
                data-testid="usage-current-window"
            >
                {openWindow == null
                    ? <div className={styles.muted}>No window is open. The next query opens one of {WINDOW_HOURS} hours.</div>
                    : <WindowMeter counted={openWindow.counted} edge={openWindow.edge} limit={WINDOW_LIMIT} />}
            </Section>
            <StatTiles tiles={[
                {
                    label: 'Left in this window',
                    value: openWindow == null ? formatInstanceSeconds(WINDOW_LIMIT) : formatInstanceSeconds(Math.max(0, WINDOW_LIMIT - openWindow.counted)),
                    detail: openWindow == null ? 'No window is open' : `Resets at ${hourMinute(openWindow.end)}`,
                },
                {
                    label: 'Counted, 7 days',
                    value: formatInstanceSeconds(weekCounted),
                    detail: `${weekWindows.filter(w => w.counted + w.edge > 0).length} windows with queries, ${atLimit} at the limit`,
                },
                {
                    label: 'Edge, 7 days',
                    value: formatInstanceSeconds(weekEdge),
                    detail: `${Math.round((weekEdge / (weekCounted + weekEdge)) * 100)}% of all, free`,
                },
            ]} />
            <Section title="Your last 5 windows">
                <WindowMeterList
                    aria-label="The last 5 windows"
                    limit={WINDOW_LIMIT}
                    rows={windowRows(USAGE_WINDOWS.slice(-5))}
                />
            </Section>
            <Section title="Days of the last 30 days">
                <LineChart
                    labels={USAGE_DAYS.map(day => formatDate(day.day).slice(5))}
                    series={daySeries}
                    formatValue={formatInstanceSecondsShort}
                    aria-label="Instance seconds per day of the last 30 days, counted and at the edge"
                />
            </Section>
            <div className={styles.columns}>
                <Section title="This window by app" flush>
                    <ResponsiveTable aria-label="This window by app" columns={appColumns} rows={byApp} rowKey={row => row.app.id} empty="No query in this window" />
                </Section>
                <Section title="Top queries of this window" flush>
                    <ResponsiveTable
                        aria-label="Top queries of this window"
                        columns={queryColumns}
                        rows={topQueries}
                        rowKey={query => query.id}
                        onRowClick={query => navigate(`/history?query=${encodeURIComponent(query.id)}`)}
                        empty="No counted query in this window"
                    />
                </Section>
            </div>
        </ServicePage>
    );
}
