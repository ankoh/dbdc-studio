// Compute: the compute pools of the account where the queries run. A card per pool with its state and load, the detail
// of a pool with its load over the last day and its settings. A mock with fake data, nothing is suspended or resized.
import * as React from 'react';
import * as styles from '../service_layouts.module.css';

import { useNavigate, useParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { ToggleSwitch } from '@akohn/dashql-react/components/toggle_switch';

import { KeyValueList, Section, ServicePage, StatTiles, StatusLabel, type Status } from '../service_page.js';
import { LineChart } from '../charts.js';
import { COMPUTE_POOLS, MOCK_NOW, formatTime, type ComputePool, type ComputeSize, type ComputeState } from '../mock_data.js';

const STATE: Record<ComputeState, [Status, string]> = {
    running: ['good', 'Running'],
    suspended: ['neutral', 'Suspended'],
    resizing: ['running', 'Resizing'],
};

const SIZES: ComputeSize[] = ['XS', 'S', 'M', 'L', 'XL', '2XL', '4XL'];

/// The state of the pools of the page, the mock keeps a toggle of Suspend and Resume until the page is left
function usePoolStates(): [Record<string, ComputeState>, (name: string, state: ComputeState) => void] {
    const [states, setStates] = React.useState<Record<string, ComputeState>>(() => Object.fromEntries(COMPUTE_POOLS.map(pool => [pool.name, pool.state])));
    const setState = React.useCallback((name: string, state: ComputeState) => setStates(value => ({ ...value, [name]: state })), []);
    return [states, setState];
}

function PoolCard(props: { pool: ComputePool; state: ComputeState; onToggle: () => void; onOpen: () => void }): React.ReactElement {
    const { pool, state } = props;
    const [status, label] = STATE[state];
    const running = state === 'suspended' ? 0 : pool.running;
    const queued = state === 'suspended' ? 0 : pool.queued;
    return (
        <Section
            title={pool.name}
            actions={<StatusLabel status={status} label={label} />}
            data-testid="compute-pool"
        >
            <div className={styles.muted}>Size {pool.size} · {pool.clusters.min === pool.clusters.max ? '1 cluster' : `${pool.clusters.min}–${pool.clusters.max} clusters`} · {pool.monitor === 'NONE' ? 'no resource monitor' : pool.monitor}</div>
            <div className={styles.card_metrics}>
                <div>
                    <div className={styles.metric_label}>Running</div>
                    <div className={styles.metric_value}>{running}</div>
                </div>
                <div>
                    <div className={styles.metric_label}>Queued</div>
                    <div className={styles.metric_value}>{queued}</div>
                </div>
                <div>
                    <div className={styles.metric_label}>Credits / h</div>
                    <div className={styles.metric_value}>{state === 'suspended' ? 0 : pool.creditsPerHour}</div>
                </div>
            </div>
            <LineChart
                labels={pool.load.running.map((_, i) => formatTime(MOCK_NOW - (47 - i) * 1_800_000).slice(0, 5))}
                series={[{ name: 'Running', color: 'var(--series_1)', values: pool.load.running }]}
                formatValue={value => String(Math.round(value))}
                height={90}
                aria-label={`Running queries of ${pool.name} over the last 24 hours`}
            />
            <div className={styles.card_footer}>
                <ToggleSwitch size="medium" checked={state !== 'suspended'} onClick={props.onToggle} aria-label={state === 'suspended' ? `Resume ${pool.name}` : `Suspend ${pool.name}`} />
                <span className={styles.muted}>{state === 'suspended' ? 'Suspended' : `Suspends after ${pool.autoSuspendMinutes} min idle`}</span>
                <span className={styles.spacer} />
                <Button size={ButtonSize.Small} onClick={props.onOpen}>Details</Button>
            </div>
        </Section>
    );
}

function PoolDetail(props: { pool: ComputePool; state: ComputeState; onToggle: () => void; onBack: () => void }): React.ReactElement {
    const { pool } = props;
    const [size, setSize] = React.useState(pool.size);
    const [status, label] = STATE[props.state];
    const labels = pool.load.running.map((_, i) => formatTime(MOCK_NOW - (47 - i) * 1_800_000).slice(0, 5));
    const peak = Math.max(...pool.load.running.map((value, i) => value + pool.load.queued[i]));
    return (
        <ServicePage
            id="compute"
            title={pool.name}
            description={`A compute pool of size ${pool.size}, ${pool.creditsPerHour} credits per hour while it runs`}
            back={{ label: 'Compute', onClick: props.onBack }}
            actions={
                <Button size={ButtonSize.Small} onClick={props.onToggle}>{props.state === 'suspended' ? 'Resume' : 'Suspend'}</Button>
            }
        >
            <StatTiles tiles={[
                { label: 'State', value: label, status, detail: props.state === 'suspended' ? 'Resumes on the next query' : `${pool.clusters.current} of ${pool.clusters.max} clusters` },
                { label: 'Running now', value: String(props.state === 'suspended' ? 0 : pool.running) },
                { label: 'Queued now', value: String(props.state === 'suspended' ? 0 : pool.queued), status: pool.queued > 0 ? 'warning' : 'good', detail: pool.queued > 0 ? 'Consider more clusters' : 'No queue' },
                { label: 'Peak today', value: String(peak), detail: 'Running and queued' },
            ]} />
            <Section title="Load over the last 24 hours">
                <LineChart
                    labels={labels}
                    series={[
                        { name: 'Running', color: 'var(--series_1)', values: pool.load.running },
                        { name: 'Queued', color: 'var(--series_2)', values: pool.load.queued },
                    ]}
                    stacked
                    formatValue={value => String(Math.round(value))}
                    aria-label={`Running and queued queries of ${pool.name}`}
                />
            </Section>
            <div className={styles.columns}>
                <Section title="Settings" actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary} disabled={size === pool.size}>Apply</Button>}>
                    <div className={styles.form}>
                        <label className={styles.field}>
                            <span>Size</span>
                            <select value={size} onChange={event => setSize(event.target.value as ComputeSize)}>
                                {SIZES.map(value => <option key={value} value={value}>{value}</option>)}
                            </select>
                        </label>
                        <label className={styles.field}>
                            <span>Minimum clusters</span>
                            <input type="number" min={1} max={10} defaultValue={pool.clusters.min} />
                        </label>
                        <label className={styles.field}>
                            <span>Maximum clusters</span>
                            <input type="number" min={1} max={10} defaultValue={pool.clusters.max} />
                        </label>
                        <label className={styles.field}>
                            <span>Scaling policy</span>
                            <select defaultValue="standard">
                                <option value="standard">Standard, start clusters early</option>
                                <option value="economy">Economy, keep clusters busy</option>
                            </select>
                        </label>
                        <label className={styles.field}>
                            <span>Auto-suspend after (minutes)</span>
                            <input type="number" min={1} defaultValue={pool.autoSuspendMinutes} />
                        </label>
                        <label className={styles.field}>
                            <span>Statement timeout (minutes)</span>
                            <input type="number" min={1} defaultValue={pool.statementTimeoutMinutes} />
                        </label>
                    </div>
                </Section>
                <Section title="Details">
                    <KeyValueList items={[
                        ['Auto-resume', pool.autoResume ? 'On' : 'Off'],
                        ['Resource monitor', pool.monitor === 'NONE' ? 'None' : pool.monitor],
                        ['Credits per hour', String(pool.creditsPerHour)],
                        ['Clusters', `${pool.clusters.min}–${pool.clusters.max}, ${pool.clusters.current} running`],
                        ['Granted to', 'ANALYST, ENGINEER'],
                    ]} />
                </Section>
            </div>
        </ServicePage>
    );
}

export default function ComputePage(): React.ReactElement {
    const navigate = useNavigate();
    const name = useParams()['*'] ?? '';
    const [states, setState] = usePoolStates();
    const toggle = (pool: ComputePool) => setState(pool.name, states[pool.name] === 'suspended' ? 'running' : 'suspended');
    const pool = COMPUTE_POOLS.find(candidate => candidate.name === name);
    if (pool != null) {
        return <PoolDetail pool={pool} state={states[pool.name]} onToggle={() => toggle(pool)} onBack={() => navigate('/compute')} />;
    }
    const running = COMPUTE_POOLS.filter(candidate => states[candidate.name] !== 'suspended');
    return (
        <ServicePage
            id="compute"
            title="Compute"
            description="The compute pools that run the queries, they suspend when idle and resume on the next query"
            actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary}>New compute pool</Button>}
        >
            <StatTiles tiles={[
                { label: 'Pools running', value: `${running.length} of ${COMPUTE_POOLS.length}` },
                { label: 'Queries running', value: String(running.reduce((sum, candidate) => sum + candidate.running, 0)) },
                { label: 'Queries queued', value: String(running.reduce((sum, candidate) => sum + candidate.queued, 0)), status: 'warning', detail: 'ANALYTICS_WH is busy' },
                { label: 'Credits per hour', value: String(running.reduce((sum, candidate) => sum + candidate.creditsPerHour, 0)) },
            ]} />
            <div className={styles.cards}>
                {COMPUTE_POOLS.map(candidate => (
                    <PoolCard
                        key={candidate.name}
                        pool={candidate}
                        state={states[candidate.name]}
                        onToggle={() => toggle(candidate)}
                        onOpen={() => navigate(`/compute/${candidate.name}`)}
                    />
                ))}
            </div>
        </ServicePage>
    );
}
