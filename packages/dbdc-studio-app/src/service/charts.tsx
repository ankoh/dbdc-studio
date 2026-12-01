// The charts of the service pages, plain SVG in the tokens of the theme: stacked bars, lines and stacked areas over
// time, and a strip of runs. Every chart has a hover layer with a tooltip, a legend for more than one series, and one
// y-axis. The colors of the series are --series_<n> of service_page.module.css.
import * as React from 'react';
import * as styles from './charts.module.css';

import { useWidth } from './service_page.js';

export interface Series {
    name: string;
    /// A color of the theme, e.g. 'var(--series_1)'
    color: string;
    values: number[];
}

interface TimeChartProps {
    /// The labels of the x positions, one per value of a series
    labels: string[];
    series: Series[];
    formatValue: (value: number) => string;
    height?: number;
    /// A horizontal line, e.g. the daily budget
    threshold?: { label: string; value: number };
    'aria-label': string;
}

const MARGIN = { top: 8, right: 8, bottom: 22, left: 44 };

/// The nice upper end of an axis and its ticks
function niceScale(max: number, ticks = 4): number[] {
    if (max <= 0) return [0, 1];
    const raw = max / ticks;
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(f => f * magnitude).find(s => s >= raw) ?? raw;
    return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/// A rectangle with round top corners, the end of the data
function roundedTop(x: number, y: number, width: number, height: number, radius: number): string {
    const r = Math.min(radius, width / 2, height);
    return `M${x},${y + height}V${y + r}Q${x},${y} ${x + r},${y}H${x + width - r}Q${x + width},${y} ${x + width},${y + r}V${y + height}Z`;
}

function Legend(props: { series: Series[] }): React.ReactElement | null {
    if (props.series.length < 2) return null;
    return (
        <ul className={styles.legend}>
            {props.series.map(series => (
                <li key={series.name}>
                    <span className={styles.swatch} style={{ background: series.color }} aria-hidden="true" />
                    {series.name}
                </li>
            ))}
        </ul>
    );
}

interface TooltipState {
    index: number;
    x: number;
}

function Tooltip(props: { state: TooltipState | null; width: number; title: (index: number) => string; rows: (index: number) => [string, string, string | null][] }): React.ReactElement | null {
    if (props.state == null) return null;
    const { index, x } = props.state;
    const left = Math.min(Math.max(x + 12, 0), Math.max(0, props.width - 180));
    return (
        <div className={styles.tooltip} style={{ left }} role="status">
            <div className={styles.tooltip_title}>{props.title(index)}</div>
            {props.rows(index).map(([name, value, color]) => (
                <div key={name} className={styles.tooltip_row}>
                    {color != null && <span className={styles.swatch} style={{ background: color }} aria-hidden="true" />}
                    <span className={styles.tooltip_name}>{name}</span>
                    <span className={styles.tooltip_value}>{value}</span>
                </div>
            ))}
        </div>
    );
}

/// The axes and the grid of a chart over time
function Axes(props: { ticks: number[]; scaleY: (value: number) => number; innerWidth: number; labels: string[]; x: (index: number) => number; formatValue: (value: number) => string }): React.ReactElement {
    const every = Math.max(1, Math.ceil(props.labels.length / Math.max(1, Math.floor(props.innerWidth / 64))));
    return (
        <g>
            {props.ticks.map(tick => (
                <g key={tick} transform={`translate(0,${props.scaleY(tick)})`}>
                    <line x1={0} x2={props.innerWidth} className={tick === 0 ? styles.baseline : styles.grid} />
                    <text x={-6} dy="0.32em" textAnchor="end" className={styles.axis_label}>{props.formatValue(tick)}</text>
                </g>
            ))}
            {props.labels.map((label, i) => i % every === 0 && (
                <text key={i} x={props.x(i)} y={props.scaleY(0) + 15} textAnchor="middle" className={styles.axis_label}>{label}</text>
            ))}
        </g>
    );
}

/// Bars over time, the series stacked with a gap of the surface between them
export function StackedBarChart(props: TimeChartProps): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const width = useWidth(ref);
    const height = props.height ?? 220;
    const [hover, setHover] = React.useState<TooltipState | null>(null);
    const count = props.labels.length;
    const totals = props.labels.map((_, i) => props.series.reduce((sum, series) => sum + series.values[i], 0));
    const ticks = niceScale(Math.max(...totals, props.threshold?.value ?? 0));
    const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerHeight = height - MARGIN.top - MARGIN.bottom;
    const max = ticks[ticks.length - 1];
    const scaleY = (value: number) => innerHeight - (value / max) * innerHeight;
    const slot = count > 0 ? innerWidth / count : 0;
    const barWidth = Math.max(2, Math.min(28, slot * 0.7));
    const x = (i: number) => i * slot + slot / 2;
    const GAP = 2;
    return (
        <div ref={ref} className={styles.chart}>
            <Legend series={props.series} />
            <div className={styles.plot} onMouseLeave={() => setHover(null)}>
                {width > 0 && (
                    <svg width={width} height={height} role="img" aria-label={props['aria-label']}>
                        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
                            <Axes ticks={ticks} scaleY={scaleY} innerWidth={innerWidth} labels={props.labels} x={x} formatValue={props.formatValue} />
                            {props.labels.map((_, i) => {
                                let base = 0;
                                const visible = props.series.filter(series => series.values[i] > 0);
                                return (
                                    <g key={i} className={hover != null && hover.index !== i ? styles.dimmed : undefined}>
                                        {visible.map((series, s) => {
                                            const value = series.values[i];
                                            const y0 = scaleY(base);
                                            base += value;
                                            const y1 = scaleY(base);
                                            const top = s === visible.length - 1;
                                            const segmentHeight = Math.max(0, y0 - y1 - (s > 0 ? GAP : 0));
                                            const left = x(i) - barWidth / 2;
                                            return top
                                                ? <path key={series.name} d={roundedTop(left, y1, barWidth, segmentHeight, 4)} fill={series.color} />
                                                : <rect key={series.name} x={left} y={y1} width={barWidth} height={segmentHeight} fill={series.color} />;
                                        })}
                                    </g>
                                );
                            })}
                            {props.threshold != null && (
                                <g transform={`translate(0,${scaleY(props.threshold.value)})`}>
                                    <line x1={0} x2={innerWidth} className={styles.threshold} />
                                    <text x={innerWidth} y={-5} textAnchor="end" className={styles.threshold_label}>{props.threshold.label}</text>
                                </g>
                            )}
                            {/* The hit targets are the whole slots, wider than the bars */}
                            {props.labels.map((_, i) => (
                                <rect key={i} x={i * slot} y={0} width={slot} height={innerHeight} fill="transparent"
                                    onMouseEnter={() => setHover({ index: i, x: MARGIN.left + x(i) })} />
                            ))}
                        </g>
                    </svg>
                )}
                <Tooltip
                    state={hover}
                    width={width}
                    title={i => `${props.labels[i]} · ${props.formatValue(totals[i])}`}
                    rows={i => [...props.series].reverse().map(series => [series.name, props.formatValue(series.values[i]), series.color])}
                />
            </div>
        </div>
    );
}

/// Lines over time, or areas stacked on each other, with a crosshair
export function LineChart(props: TimeChartProps & { stacked?: boolean }): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const width = useWidth(ref);
    const height = props.height ?? 200;
    const [hover, setHover] = React.useState<TooltipState | null>(null);
    const count = props.labels.length;
    // The stacked areas end at the sums of the series below them
    const stacks = props.series.map((_, s) => props.labels.map((__, i) =>
        props.series.slice(0, s + 1).reduce((sum, series) => sum + series.values[i], 0)));
    const ends = props.stacked ? stacks : props.series.map(series => series.values);
    const ticks = niceScale(Math.max(...ends.flat(), props.threshold?.value ?? 0));
    const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerHeight = height - MARGIN.top - MARGIN.bottom;
    const max = ticks[ticks.length - 1];
    const scaleY = (value: number) => innerHeight - (value / max) * innerHeight;
    const x = (i: number) => count <= 1 ? innerWidth / 2 : (i / (count - 1)) * innerWidth;
    const line = (values: number[]) => values.map((value, i) => `${i === 0 ? 'M' : 'L'}${x(i)},${scaleY(value)}`).join('');
    const onMove = (event: React.MouseEvent<SVGRectElement>) => {
        const box = event.currentTarget.getBoundingClientRect();
        const index = Math.round(((event.clientX - box.left) / Math.max(1, box.width)) * (count - 1));
        setHover({ index: Math.min(count - 1, Math.max(0, index)), x: MARGIN.left + x(index) });
    };
    return (
        <div ref={ref} className={styles.chart}>
            <Legend series={props.series} />
            <div className={styles.plot} onMouseLeave={() => setHover(null)}>
                {width > 0 && (
                    <svg width={width} height={height} role="img" aria-label={props['aria-label']}>
                        <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
                            <Axes ticks={ticks} scaleY={scaleY} innerWidth={innerWidth} labels={props.labels} x={x} formatValue={props.formatValue} />
                            {props.stacked && props.series.map((series, s) => {
                                const upper = stacks[s];
                                const lower = s === 0 ? props.labels.map(() => 0) : stacks[s - 1];
                                const area = `${line(upper)}${lower.map((value, i) => `L${x(lower.length - 1 - i)},${scaleY(lower[lower.length - 1 - i])}`).join('')}Z`;
                                return <path key={series.name} d={area} fill={series.color} className={styles.area} />;
                            })}
                            {ends.map((values, s) => (
                                <path key={props.series[s].name} d={line(values)} fill="none" stroke={props.series[s].color} className={styles.line} />
                            ))}
                            {props.threshold != null && (
                                <g transform={`translate(0,${scaleY(props.threshold.value)})`}>
                                    <line x1={0} x2={innerWidth} className={styles.threshold} />
                                    <text x={innerWidth} y={-5} textAnchor="end" className={styles.threshold_label}>{props.threshold.label}</text>
                                </g>
                            )}
                            {hover != null && (
                                <g>
                                    <line x1={x(hover.index)} x2={x(hover.index)} y1={0} y2={innerHeight} className={styles.crosshair} />
                                    {ends.map((values, s) => (
                                        <circle key={s} cx={x(hover.index)} cy={scaleY(values[hover.index])} r={4} fill={props.series[s].color} className={styles.marker} />
                                    ))}
                                </g>
                            )}
                            <rect x={0} y={0} width={innerWidth} height={innerHeight} fill="transparent" onMouseMove={onMove} />
                        </g>
                    </svg>
                )}
                <Tooltip
                    state={hover}
                    width={width}
                    title={i => props.labels[i]}
                    rows={i => [...props.series].reverse().map(series => [series.name, props.formatValue(series.values[i]), series.color])}
                />
            </div>
        </div>
    );
}

export interface StripItem {
    key: string;
    /// The height of the bar relative to the largest one, 0 draws a stub
    value: number;
    status: 'good' | 'warning' | 'critical';
    label: string;
}

/// A good run takes the first series color, the Verdigris of the Database.com charts, not the green of the status tokens
const STRIP_COLORS: Record<StripItem['status'], string> = {
    good: 'var(--series_1)',
    warning: 'var(--color_attention_fg)',
    critical: 'var(--color_danger_emphasis)',
};

/// A strip of runs, a bar per run as high as its value in the color of its state, e.g. the loads of a pipeline.
/// The state is in the tooltip too, never color alone.
export function RunStrip(props: { items: StripItem[]; height?: number; 'aria-label': string; onSelect?: (key: string) => void }): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const width = useWidth(ref);
    const height = props.height ?? 72;
    const [hover, setHover] = React.useState<TooltipState | null>(null);
    const max = Math.max(1, ...props.items.map(item => item.value));
    const slot = props.items.length > 0 ? width / props.items.length : 0;
    const barWidth = Math.max(2, slot - 2);
    return (
        <div ref={ref} className={styles.chart}>
            <div className={styles.plot} onMouseLeave={() => setHover(null)}>
                {width > 0 && (
                    <svg width={width} height={height} role="img" aria-label={props['aria-label']}>
                        <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className={styles.baseline} />
                        {props.items.map((item, i) => {
                            const barHeight = Math.max(3, (item.value / max) * (height - 4));
                            return (
                                <g key={item.key} className={hover != null && hover.index !== i ? styles.dimmed : undefined}>
                                    <path d={roundedTop(i * slot + 1, height - 1 - barHeight, barWidth, barHeight, 2)} fill={STRIP_COLORS[item.status]} />
                                    <rect x={i * slot} y={0} width={slot} height={height} fill="transparent"
                                        onMouseEnter={() => setHover({ index: i, x: i * slot })}
                                        onClick={() => props.onSelect?.(item.key)} />
                                </g>
                            );
                        })}
                    </svg>
                )}
                <Tooltip state={hover} width={width} title={i => props.items[i].label} rows={() => []} />
            </div>
        </div>
    );
}

/// The phases of a query as a bar: queued, compiling and executing, relative to the longest query of a list
export function PhaseBar(props: { phases: { name: string; value: number; color: string }[]; max: number }): React.ReactElement {
    const total = props.phases.reduce((sum, phase) => sum + phase.value, 0);
    // A logarithmic length, the durations of queries span from milliseconds to hours
    const share = props.max <= 0 ? 0 : Math.log1p(total) / Math.log1p(props.max);
    return (
        <span className={styles.phase_bar} title={props.phases.map(phase => `${phase.name} ${Math.round(phase.value)} ms`).join(' · ')}>
            <span className={styles.phase_track} style={{ width: `${Math.max(4, share * 100)}%` }}>
                {props.phases.filter(phase => phase.value > 0).map(phase => (
                    <span key={phase.name} style={{ flexGrow: phase.value, background: phase.color }} />
                ))}
            </span>
        </span>
    );
}

/// Bars of one measure next to their labels, the longest bar is the largest value, e.g. the top terms of an index.
/// One color, the values are text beside the bars.
export function BarList(props: { items: { label: string; value: number }[]; formatValue: (value: number) => string; 'aria-label': string; mono?: boolean }): React.ReactElement {
    const max = Math.max(1, ...props.items.map(item => item.value));
    return (
        <ul className={styles.bar_list} aria-label={props['aria-label']}>
            {props.items.map(item => (
                <li key={item.label} className={styles.bar_list_row}>
                    <span className={props.mono ? styles.bar_list_label_mono : styles.bar_list_label}>{item.label}</span>
                    <span className={styles.bar_list_track} aria-hidden="true">
                        <span style={{ width: `${Math.max(1, (item.value / max) * 100)}%` }} />
                    </span>
                    <span className={styles.bar_list_value}>{props.formatValue(item.value)}</span>
                </li>
            ))}
        </ul>
    );
}

/// A small bar per value without axes, e.g. the scans per day in a row of a table. The labels and the total are text
/// next to it, the bars only show the shape.
export function Sparkline(props: { values: number[]; title: string }): React.ReactElement {
    const max = Math.max(...props.values);
    const width = props.values.length * 5 - 1;
    const height = 18;
    return (
        <svg className={styles.sparkline} width={width} height={height} role="img" aria-label={props.title}>
            <title>{props.title}</title>
            {props.values.map((value, i) => {
                const barHeight = max <= 0 ? 0 : Math.max(1.5, (value / max) * height);
                return max <= 0
                    ? <rect key={i} x={i * 5} y={height - 1} width={4} height={1} className={styles.sparkline_empty} />
                    : <rect key={i} x={i * 5} y={height - barHeight} width={4} height={barHeight} rx={1} className={styles.sparkline_bar} />;
            })}
        </svg>
    );
}

/// A thin bar of a value relative to the largest of a list, e.g. the instance seconds of a query in History
export function InlineBar(props: { value: number; max: number; color: string }): React.ReactElement {
    const share = props.max <= 0 ? 0 : props.value / props.max;
    return (
        <span className={styles.inline_bar} aria-hidden="true">
            <span style={{ width: `${Math.max(2, share * 100)}%`, background: props.color }} />
        </span>
    );
}

/// The progress of a task, e.g. the build of an index: the track is the whole
export function ProgressBar(props: { value: number; label: string }): React.ReactElement {
    return (
        <div className={styles.progress} role="progressbar" aria-label={props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(props.value * 100)}>
            <span style={{ width: `${Math.min(1, props.value) * 100}%` }} />
        </div>
    );
}
