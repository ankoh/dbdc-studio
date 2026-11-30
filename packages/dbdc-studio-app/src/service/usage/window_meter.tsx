// The meters of the windows. The counted instance seconds and the free ones at the edge have bars of their own: the
// counted bar is the progress toward the limit, its track ends at the limit. The edge has no limit, its bar is in the
// scale of the limit as long as it stays below, the scale grows with it beyond. One color for what counts, a grey for
// the edge: a window at the limit says so in its text, not in another color.
import * as React from 'react';
import * as styles from './window_meter.module.css';

import { classNames } from '@akohn/dashql-react/dom/classnames';

import { formatInstanceSeconds } from '../mock_data.js';

const percent = (share: number) => `${Math.min(1, share) * 100}%`;

/// The counted bar: the track is the limit, the fill the counted seconds
function CountedBar(props: { counted: number; limit: number; thin?: boolean; label: string }): React.ReactElement {
    const share = props.counted / props.limit;
    return (
        <div
            className={classNames(styles.bar, props.thin && styles.bar_thin)}
            role="meter"
            aria-label={props.label}
            aria-valuemin={0}
            aria-valuemax={props.limit}
            aria-valuenow={Math.round(props.counted)}
            aria-valuetext={`${formatInstanceSeconds(props.counted)} of ${formatInstanceSeconds(props.limit)}, ${Math.round(share * 100)}%`}
        >
            <div className={styles.counted_track} />
            <div className={styles.counted} style={{ width: percent(share) }} />
        </div>
    );
}

/// The open window: the counted seconds against the limit, the edge below with a bar of its own
export function WindowMeter(props: { counted: number; edge: number; limit: number }): React.ReactElement {
    const { counted, edge, limit } = props;
    const share = counted / limit;
    const edgeScale = Math.max(limit, edge);
    return (
        <div className={styles.meter} data-testid="window-meter">
            <div className={styles.row}>
                <div className={styles.row_head}>
                    <span className={styles.row_title}>Counted toward the limit</span>
                    <span className={styles.share}>{share >= 1 ? 'At the limit' : `${Math.round(share * 100)}%`}</span>
                </div>
                <div className={styles.figure}>
                    <span className={styles.value}>{formatInstanceSeconds(counted)}</span>
                    <span className={styles.of}>of {formatInstanceSeconds(limit)}, {formatInstanceSeconds(Math.max(0, limit - counted))} left</span>
                </div>
                <CountedBar counted={counted} limit={limit} label="Counted instance seconds of the window" />
            </div>
            <div className={styles.row}>
                <div className={styles.row_head}>
                    <span className={styles.row_title}>At the edge, free</span>
                    <span className={styles.of}>No limit</span>
                </div>
                <div className={styles.figure}>
                    <span className={styles.value_small}>{formatInstanceSeconds(edge)}</span>
                    <span className={styles.of}>{edge > limit ? `${(edge / limit).toFixed(1)}× the limit, not counted` : 'not counted'}</span>
                </div>
                <div className={styles.bar} role="img" aria-label={`Edge: ${formatInstanceSeconds(edge)}, free`} data-testid="window-edge">
                    <div className={styles.edge} style={{ width: percent(edge / edgeScale) }} />
                </div>
            </div>
        </div>
    );
}

export interface MeterListRow {
    key: string;
    label: string;
    /// A note after the label, e.g. that the window is open
    note?: string;
    counted: number;
    edge: number;
    /// Idle windows without a query, a run of them is one row
    idle?: boolean;
}

/// One row per window: the counted seconds against the limit with their share, below them the free seconds at the
/// edge, both bars in the scale of the limit so that they compare. An edge past the limit fills its bar, its figure
/// tells how far. A run of idle windows is one quiet row.
export function WindowMeterList(props: { rows: MeterListRow[]; limit: number; 'aria-label': string; idleText?: string }): React.ReactElement {
    return (
        <div className={styles.list_container}>
            <ul className={styles.list} aria-label={props['aria-label']}>
                {props.rows.map(row => {
                    const share = row.counted / props.limit;
                    if (row.idle) {
                        return (
                            <li key={row.key} className={classNames(styles.list_row, styles.list_idle)}>
                                <span className={styles.list_label}>{row.label}</span>
                                <span className={styles.list_idle_text}>{props.idleText ?? 'Idle, no queries'}</span>
                            </li>
                        );
                    }
                    return (
                        <li key={row.key} className={styles.list_row}>
                            <span className={styles.list_label}>
                                {row.label}
                                {row.note != null && <span className={styles.list_note}>{row.note}</span>}
                            </span>
                            <span className={styles.list_bar}>
                                <CountedBar counted={row.counted} limit={props.limit} thin label={`Counted in ${row.label}`} />
                            </span>
                            <span className={styles.list_seconds}>{formatInstanceSeconds(row.counted)}</span>
                            <span className={styles.list_kind} data-at-limit={share >= 1 || undefined}>
                                {share >= 1 ? 'Limit' : `${Math.round(share * 100)}%`}
                            </span>
                            <span className={styles.list_edge_bar}>
                                <span className={classNames(styles.bar, styles.bar_thin)} role="img" aria-label={`Edge in ${row.label}: ${formatInstanceSeconds(row.edge)}, free`}>
                                    <span className={styles.edge} style={{ width: percent(row.edge / props.limit) }} />
                                </span>
                            </span>
                            <span className={styles.list_edge_seconds}>{formatInstanceSeconds(row.edge)}</span>
                            <span className={styles.list_edge_kind}>Edge</span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
