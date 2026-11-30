// Account usage: the instance seconds of every user of the account, for the admins. Every user has a limit per window
// of five hours, the edge is free. The open windows of the users against the limit, the days of the last 30 days, and
// the users and the apps that used them. My usage shows the signed-in user only. A mock with fake data.
import * as React from 'react';
import * as layouts from '../service_layouts.module.css';

import { useNavigate } from 'react-router-dom';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';

import { ResponsiveTable, Section, ServicePage, StatTiles, type Column } from '../service_page.js';
import { LineChart, type Series } from '../charts.js';
import { WindowMeterList, type MeterListRow } from '../usage/window_meter.js';
import {
    ACCOUNT,
    ACCOUNT_USAGE,
    APPS,
    CURRENT_USER,
    USAGE_DAYS,
    WINDOW_HOURS,
    WINDOW_LIMIT,
    formatDate,
    formatInstanceSeconds,
    formatInstanceSecondsShort,
    formatTime,
    type UserUsage,
} from '../mock_data.js';

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);
const counted30d = (user: UserUsage) => total(user.days.map(day => day.counted));
const edge30d = (user: UserUsage) => total(user.days.map(day => day.edge));

interface AppTotal {
    id: string;
    name: string;
    counted: number;
}

export default function AccountUsagePage(): React.ReactElement {
    const navigate = useNavigate();
    const users = [...ACCOUNT_USAGE].sort((a, b) => counted30d(b) - counted30d(a));
    const counted = total(users.map(counted30d));
    const edge = total(users.map(edge30d));
    const open = users.filter(user => user.open != null);
    const atLimitNow = open.filter(user => user.open!.counted >= WINDOW_LIMIT);
    const atLimit7d = total(users.map(user => user.atLimit7d));

    // The open windows, the fullest first, the users without one at the end
    const windowRows: MeterListRow[] = [
        ...open.sort((a, b) => b.open!.counted - a.open!.counted).map(user => ({
            key: user.name,
            label: user.name,
            note: `until ${formatTime(user.open!.end).slice(0, 5)}`,
            counted: user.open!.counted,
            edge: user.open!.edge,
        })),
        ...users.filter(user => user.open == null).map(user => ({ key: user.name, label: user.name, counted: 0, edge: 0, idle: true })),
    ];

    const daySeries: Series[] = [
        { name: 'Counted', color: 'var(--series_counted)', values: USAGE_DAYS.map((_, i) => total(users.map(user => user.days[i].counted))) },
        { name: 'Edge, free', color: 'var(--series_edge)', values: USAGE_DAYS.map((_, i) => total(users.map(user => user.days[i].edge))) },
    ];

    const apps: AppTotal[] = APPS.map(app => ({
        id: app.id,
        name: app.name,
        counted: total(users.map(user => counted30d(user) * (user.apps.find(([id]) => id === app.id)?.[1] ?? 0))),
    })).sort((a, b) => b.counted - a.counted);

    const userColumns: Column<UserUsage>[] = [
        { key: 'user', header: 'User', narrow: 'title', render: user => user.name === CURRENT_USER.name ? `${user.name} (you)` : user.name },
        {
            key: 'share', header: 'Share of the account', width: '150px', narrow: 'hidden', render: user => (
                <span className={layouts.share_bar} aria-hidden="true">
                    <span style={{ width: `${counted > 0 ? (counted30d(user) / counted) * 100 : 0}%` }} />
                </span>
            ),
        },
        { key: 'counted', header: 'Counted', width: '110px', align: 'end', narrow: 'trailing', render: user => formatInstanceSeconds(counted30d(user)) },
        { key: 'edge', header: 'Edge, free', width: '110px', align: 'end', render: user => formatInstanceSeconds(edge30d(user)) },
        { key: 'limit', header: 'At the limit, 7 d', width: '120px', align: 'end', render: user => user.atLimit7d === 0 ? '—' : `${user.atLimit7d} windows` },
    ];
    const appColumns: Column<AppTotal>[] = [
        { key: 'app', header: 'App', narrow: 'title', render: app => app.name },
        {
            key: 'share', header: 'Share', width: '150px', narrow: 'hidden', render: app => (
                <span className={layouts.share_bar} aria-hidden="true">
                    <span style={{ width: `${counted > 0 ? (app.counted / counted) * 100 : 0}%` }} />
                </span>
            ),
        },
        { key: 'counted', header: 'Counted', width: '110px', align: 'end', narrow: 'trailing', render: app => formatInstanceSeconds(app.counted) },
    ];

    return (
        <ServicePage
            id="account-usage"
            title="Account usage"
            description={`The instance seconds of all ${users.length} users of ${ACCOUNT.name}. Every user may use ${WINDOW_LIMIT.toLocaleString('en-US')} per window of ${WINDOW_HOURS} hours, the edge is free.`}
            actions={<Button size={ButtonSize.Small} onClick={() => navigate('/usage')}>My usage</Button>}
        >
            <StatTiles tiles={[
                { label: 'Counted, 30 days', value: formatInstanceSecondsShort(counted), detail: `All users, ${formatInstanceSecondsShort(counted / 30)} per day` },
                { label: 'Edge, 30 days', value: formatInstanceSecondsShort(edge), detail: `${Math.round((edge / (counted + edge)) * 100)}% of all, free` },
                {
                    label: 'Open windows', value: `${open.length} of ${users.length}`,
                    detail: atLimitNow.length > 0 ? `${atLimitNow.map(user => user.name).join(', ')} at the limit` : 'No user at the limit',
                    status: atLimitNow.length > 0 ? 'warning' : undefined,
                },
                { label: 'At the limit, 7 days', value: `${atLimit7d} windows`, detail: `${users.filter(user => user.atLimit7d > 0).length} users reached it` },
            ]} />
            <Section title="Open windows of the users">
                <WindowMeterList aria-label="Open windows of the users" limit={WINDOW_LIMIT} rows={windowRows} idleText="No open window" />
            </Section>
            <Section title="Days of the last 30 days, all users">
                <LineChart
                    labels={USAGE_DAYS.map(day => formatDate(day.day).slice(5))}
                    series={daySeries}
                    formatValue={formatInstanceSecondsShort}
                    aria-label="Instance seconds of the account per day of the last 30 days, counted and at the edge"
                />
            </Section>
            <div className={layouts.columns}>
                <Section title="By user, 30 days" flush>
                    <ResponsiveTable aria-label="By user" columns={userColumns} rows={users} rowKey={user => user.name} />
                </Section>
                <Section title="By app, 30 days" flush>
                    <ResponsiveTable aria-label="By app" columns={appColumns} rows={apps.filter(app => app.counted > 0)} rowKey={app => app.id} />
                </Section>
            </div>
        </ServicePage>
    );
}
