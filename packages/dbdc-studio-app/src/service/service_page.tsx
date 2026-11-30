// The parts that the service pages share: the white card of the page with its header, sections, stat tiles, status
// labels and a table that turns into a list of rows when its container is as narrow as a phone. The pages are mocks
// with fake data (mock_data.ts), the header says so.
import * as React from 'react';
import * as styles from './service_page.module.css';

import { Tag, TagVariant } from '@akohn/dashql-react/components/tag';
import { IndicatorStatus, StatusIndicator } from '@akohn/dashql-react/components/status_indicator';
import { COMPACT_WIDTH_QUERY, useMediaQuery } from '@akohn/dashql-react/dom/media_query';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { CompactChrome } from '../app/compact_chrome.js';

/// A container narrower than this gets the layout of a phone (NARROW_CONTAINER_WIDTH of DashQL)
export const NARROW_CONTAINER_WIDTH = 600;

/// Is the element narrower than `width`? Follows the size of the element, not the window, so that a narrow pane of a
/// wide window gets the narrow layout too.
export function useNarrow(ref: React.RefObject<HTMLElement | null>, width = NARROW_CONTAINER_WIDTH): boolean {
    const [narrow, setNarrow] = React.useState(false);
    React.useLayoutEffect(() => {
        const element = ref.current;
        if (element == null) return;
        const update = () => setNarrow(element.getBoundingClientRect().width < width);
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref, width]);
    return narrow;
}

/// The width of an element, 0 before it is measured
export function useWidth(ref: React.RefObject<HTMLElement | null>): number {
    const [width, setWidth] = React.useState(0);
    React.useLayoutEffect(() => {
        const element = ref.current;
        if (element == null) return;
        const update = () => setWidth(Math.floor(element.getBoundingClientRect().width));
        update();
        const observer = new ResizeObserver(update);
        observer.observe(element);
        return () => observer.disconnect();
    }, [ref]);
    return width;
}

/// The tag that marks a page or a part of a page as fake data
export function MockBadge(): React.ReactElement {
    return (
        <Tag variant={TagVariant.Outline} className={styles.mock_badge} data-testid="mock-badge" title="This page shows fake data, the service doesn't provide it yet">
            Mock data
        </Tag>
    );
}

interface ServicePageProps {
    /// The id of the page, `data-service-page` of its root
    id: string;
    title: string;
    description: string;
    /// The buttons at the end of the header
    actions?: React.ReactNode;
    /// A link back, e.g. from the detail of a pipeline to the list
    back?: { label: string; onClick: () => void };
    children: React.ReactNode;
    /// The content fills the card without padding and scrolling, the page lays it out itself, e.g. panes
    fill?: boolean;
    /// The parts of a page as tabs below the header, e.g. the objects and the indexes of the catalog
    tabs?: Tab[];
}

/// A tab of a TabBar
export interface Tab {
    key: string;
    label: string;
    selected: boolean;
    onSelect: () => void;
}

/// Tabs with an underline that sits on the line below them: the parts of a page in its header (`pages`, links to the
/// pages of the parts), or the tabs of a pane, e.g. the details of an object of the catalog
export function TabBar(props: { tabs: Tab[]; pages?: boolean; 'aria-label': string; className?: string }): React.ReactElement {
    const tabs = props.tabs.map(tab => (
        <button key={tab.key} type="button"
            className={classNames(styles.tab, tab.selected && styles.tab_selected)}
            {...(props.pages
                ? { 'data-page-tab': tab.key, 'aria-current': tab.selected ? 'page' as const : undefined }
                : { 'data-tab': tab.key, role: 'tab', 'aria-selected': tab.selected })}
            onClick={tab.onSelect}>
            {tab.label}
        </button>
    ));
    return props.pages
        ? <nav className={classNames(styles.tabs, props.className)} aria-label={props['aria-label']}>{tabs}</nav>
        : <div className={classNames(styles.tabs, props.className)} role="tablist" aria-label={props['aria-label']}>{tabs}</div>;
}

/// A service page: a white card like the workbook page, its header with the title and the mock badge, and the content
export function ServicePage(props: ServicePageProps): React.ReactElement {
    const compact = useMediaQuery(COMPACT_WIDTH_QUERY);
    return (
        <div className={styles.page} data-service-page={props.id}>
            {compact && <CompactChrome className={styles.chrome} workbookId={null} />}
            <div className={styles.card}>
                <header className={styles.header}>
                    <div className={styles.header_text}>
                        {props.back != null && (
                            <button type="button" className={styles.back} onClick={props.back.onClick}>
                                ‹ {props.back.label}
                            </button>
                        )}
                        <div className={styles.title_row}>
                            <h1 className={styles.title}>{props.title}</h1>
                            <MockBadge />
                        </div>
                        <p className={styles.description}>{props.description}</p>
                    </div>
                    {props.actions != null && <div className={styles.header_actions}>{props.actions}</div>}
                    {props.tabs != null && <TabBar pages aria-label={`Parts of ${props.title}`} tabs={props.tabs} />}
                </header>
                <main className={props.fill ? styles.content_fill : styles.content}>
                    {props.children}
                </main>
            </div>
        </div>
    );
}

/// A section of a page, a card with a title
export function Section(props: {
    title?: string;
    actions?: React.ReactNode;
    children: React.ReactNode;
    /// No padding, e.g. for a table that reaches the edges
    flush?: boolean;
    className?: string;
    'data-testid'?: string;
}): React.ReactElement {
    return (
        <section className={classNames(styles.section, props.className)} data-testid={props['data-testid']}>
            {(props.title != null || props.actions != null) && (
                <header className={styles.section_header}>
                    {props.title != null && <h2 className={styles.section_title}>{props.title}</h2>}
                    {props.actions != null && <div className={styles.section_actions}>{props.actions}</div>}
                </header>
            )}
            <div className={props.flush ? styles.section_body_flush : styles.section_body}>{props.children}</div>
        </section>
    );
}

export interface StatTile {
    label: string;
    value: string;
    /// A line below the value, e.g. the change to the last period
    detail?: string;
    status?: Status;
}

/// The headline numbers of a page, two columns on a phone
export function StatTiles(props: { tiles: StatTile[] }): React.ReactElement {
    return (
        <div className={styles.stat_tiles}>
            {props.tiles.map(tile => (
                <div key={tile.label} className={styles.stat_tile}>
                    <div className={styles.stat_label}>{tile.label}</div>
                    <div className={styles.stat_value}>{tile.value}</div>
                    {tile.detail != null && (
                        <div className={styles.stat_detail}>
                            {tile.status != null && <StatusDot status={tile.status} />}
                            {tile.detail}
                        </div>
                    )}
                </div>
            ))}
        </div>
    );
}

/// The states of a thing, their colors are reserved for them
export type Status = 'good' | 'warning' | 'critical' | 'neutral' | 'running';

/// The states in the status indicators of DashQL, the ones of the runs of a workbook. DashQL has no indicator of a
/// warning, it takes the glyph of a skipped run in the color of attention.
const STATUS_INDICATORS: Record<Status, [IndicatorStatus, string | undefined]> = {
    good: [IndicatorStatus.Succeeded, undefined],
    critical: [IndicatorStatus.Failed, undefined],
    running: [IndicatorStatus.Running, undefined],
    neutral: [IndicatorStatus.None, undefined],
    warning: [IndicatorStatus.Skip, 'var(--color_attention_fg)'],
};

export function StatusDot(props: { status: Status }): React.ReactElement {
    const [indicator, fill] = STATUS_INDICATORS[props.status];
    return (
        <span className={styles.status_dot} data-status={props.status} aria-hidden="true">
            <StatusIndicator status={indicator} fill={fill} width="14px" height="14px" />
        </span>
    );
}

/// A state with its glyph and its label, never color alone
export function StatusLabel(props: { status: Status; label: string }): React.ReactElement {
    return (
        <span className={styles.status_label} data-status={props.status}>
            <StatusDot status={props.status} />
            {props.label}
        </span>
    );
}

export interface Column<Row> {
    key: string;
    header: string;
    render: (row: Row) => React.ReactNode;
    align?: 'start' | 'end';
    /// The width of the column in a wide table, e.g. '120px'
    width?: string;
    /// Where the column shows in a narrow list: the title line, the line below it, or not at all
    narrow?: 'title' | 'trailing' | 'detail' | 'hidden';
    mono?: boolean;
    /// The column takes the room that the others leave and truncates its text, e.g. the SQL of a query
    fill?: boolean;
}

interface ResponsiveTableProps<Row> {
    columns: Column<Row>[];
    rows: Row[];
    rowKey: (row: Row) => string;
    onRowClick?: (row: Row) => void;
    selectedKey?: string | null;
    'aria-label': string;
    /// Shown without rows
    empty?: string;
}

/// A table that shows its rows as a list of two lines when its container is as narrow as a phone: the title columns and
/// the trailing ones in the first line, the detail columns below
export function ResponsiveTable<Row>(props: ResponsiveTableProps<Row>): React.ReactElement {
    const ref = React.useRef<HTMLDivElement>(null);
    const narrow = useNarrow(ref);
    const { columns, rows, rowKey, onRowClick } = props;
    const body = rows.length === 0 ? (
        <div className={styles.table_empty}>{props.empty ?? 'Nothing to show'}</div>
    ) : narrow ? (
        <ul className={styles.list} aria-label={props['aria-label']}>
            {rows.map(row => {
                const key = rowKey(row);
                const cells = (where: Column<Row>['narrow']) => columns.filter(column => (column.narrow ?? 'detail') === where);
                const content = (
                    <>
                        <div className={styles.list_line}>
                            <span className={styles.list_title}>
                                {cells('title').map(column => <span key={column.key} className={column.mono ? styles.mono : undefined}>{column.render(row)}</span>)}
                            </span>
                            <span className={styles.list_trailing}>
                                {cells('trailing').map(column => <span key={column.key}>{column.render(row)}</span>)}
                            </span>
                        </div>
                        <div className={styles.list_detail}>
                            {cells('detail').map(column => (
                                <span key={column.key} className={column.mono ? styles.mono : undefined}>{column.render(row)}</span>
                            ))}
                        </div>
                    </>
                );
                return (
                    <li key={key} className={classNames(styles.list_row, key === props.selectedKey && styles.row_selected)}>
                        {onRowClick != null
                            ? <button type="button" className={styles.list_button} onClick={() => onRowClick(row)}>{content}</button>
                            : content}
                    </li>
                );
            })}
        </ul>
    ) : (
        <table className={styles.table} aria-label={props['aria-label']}>
            <thead>
                <tr>
                    {columns.map(column => (
                        <th key={column.key} style={{ width: column.width }} className={column.align === 'end' ? styles.align_end : undefined}>
                            {column.header}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {rows.map(row => {
                    const key = rowKey(row);
                    return (
                        <tr
                            key={key}
                            className={classNames(onRowClick != null && styles.row_clickable, key === props.selectedKey && styles.row_selected)}
                            onClick={onRowClick == null ? undefined : () => onRowClick(row)}
                            tabIndex={onRowClick == null ? undefined : 0}
                            onKeyDown={onRowClick == null ? undefined : event => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onRowClick(row);
                                }
                            }}
                        >
                            {columns.map(column => (
                                <td key={column.key} className={classNames(column.align === 'end' && styles.align_end, column.mono && styles.mono, column.fill && styles.cell_fill)}>
                                    {column.render(row)}
                                </td>
                            ))}
                        </tr>
                    );
                })}
            </tbody>
        </table>
    );
    return <div ref={ref} className={styles.table_container}>{body}</div>;
}

/// A list of label and value pairs, e.g. the settings of a pipeline
export function KeyValueList(props: { items: [string, React.ReactNode][] }): React.ReactElement {
    return (
        <dl className={styles.key_values}>
            {props.items.map(([key, value]) => (
                <React.Fragment key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                </React.Fragment>
            ))}
        </dl>
    );
}

/// A row of controls above the content of a page, it wraps on a narrow window
export function Toolbar(props: { children: React.ReactNode }): React.ReactElement {
    return <div className={styles.toolbar}>{props.children}</div>;
}

/// A native select in the style of the app
export function Select<T extends string>(props: {
    label: string;
    value: T;
    options: readonly (T | [T, string])[];
    onChange: (value: T) => void;
}): React.ReactElement {
    return (
        <label className={styles.select}>
            <span className={styles.select_label}>{props.label}</span>
            <select value={props.value} onChange={event => props.onChange(event.target.value as T)}>
                {props.options.map(option => {
                    const [value, label] = Array.isArray(option) ? option : [option, option];
                    return <option key={value} value={value}>{label}</option>;
                })}
            </select>
        </label>
    );
}
