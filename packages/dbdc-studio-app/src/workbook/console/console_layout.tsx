import * as React from 'react';
import * as styles from './console_layout.module.css';

import { Button, IconButton, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { PlusIcon, XIcon } from '@akohn/dashql-react/components/symbol_icon';
import { SegmentedControl, SegmentedControlSize } from '@akohn/dashql-react/components/segmented_control';
import { VerticalSplit } from '@akohn/dashql-react/components/vertical_split';
import { classNames } from '@akohn/dashql-react/dom/classnames';
import { COMPACT_WIDTH_QUERY, useMediaQuery } from '@akohn/dashql-react/dom/media_query';

/// A tab of the console, a script of the workbook
export interface ConsoleTab {
    scriptKey: number;
    /// The name of the script
    label: string;
    /// A script that doesn't exist yet, e.g. the first one of the greeter: there is nothing to delete
    draft?: boolean;
}

export interface ConsoleLayoutProps {
    /// The tabs in the order of the scripts of the workbook
    tabs: readonly ConsoleTab[];
    /// The script whose tab shows, null without scripts
    activeTab: number | null;
    /// Show the tab of a script
    onSelectTab: (scriptKey: number) => void;
    /// Add a script after the others. Without it, e.g. in a read-only workbook, the strip has no button.
    onAddTab?: () => void;
    /// Delete the script of a tab. Without it, e.g. in a read-only workbook, the tabs have no button to close them.
    onCloseTab?: (scriptKey: number) => void;
    // The parts of the active tab are slots, they read the runtime
    /// The header of the script above its editor: its name, its connection and its menu
    header: () => React.ReactNode;
    /// The editor of the script, it fills the pane above the results
    editor: () => React.ReactNode;
    /// The results of the latest query of the script below the editor
    results: () => React.ReactNode;
    /// The sections of the sidebar right of the editor and the results, none without
    sidebar?: () => React.ReactNode;
    /// The keys below the editor that the keyboard of a touch screen lacks
    keyBar?: () => React.ReactNode;
    /// The latest run of the active script, e.g. the id of its latest query. A new one shows the results on a compact
    /// window.
    runKey?: number | null;
}

/// The panes of the console on a compact window, one shows at a time
export enum ConsolePane {
    Editor = 'editor',
    Results = 'results',
    Sidebar = 'sidebar',
}

const PANES: [ConsolePane, string][] = [
    [ConsolePane.Editor, 'SQL'],
    [ConsolePane.Results, 'Results'],
    [ConsolePane.Sidebar, 'Inputs'],
];

/// The pane that a compact console shows: the editor until the active script runs, then its results. Another tab keeps
/// the pane.
function useCompactPane(activeTab: number | null, runKey: number | null): [ConsolePane, (pane: ConsolePane) => void] {
    const [pane, setPane] = React.useState(ConsolePane.Editor);
    // The tab and the run of the last render, a change adjusts the pane while rendering
    const [seen, setSeen] = React.useState({ activeTab, runKey });
    if (seen.activeTab !== activeTab || seen.runKey !== runKey) {
        if (activeTab === seen.activeTab && runKey != null) setPane(ConsolePane.Results);
        setSeen({ activeTab, runKey });
    }
    return [pane, setPane];
}

/// The console of a workbook: the scripts as tabs, the editor of the active one over its results, and a sidebar on the
/// right. A compact window shows one of them at a time, a segmented control picks it (docs/design/narrow_layouts.md).
export function ConsoleLayout(props: ConsoleLayoutProps): React.ReactElement {
    const { tabs, activeTab, onSelectTab, onAddTab, onCloseTab } = props;
    const compact = useMediaQuery(COMPACT_WIDTH_QUERY);
    const [pane, setPane] = useCompactPane(activeTab, props.runKey ?? null);
    const panes = props.sidebar == null ? PANES.filter(([value]) => value !== ConsolePane.Sidebar) : PANES;
    const editorPane = (
        <div className={styles.editor_pane}>
            {props.header()}
            <div className={styles.editor}>{props.editor()}</div>
            {props.keyBar?.()}
        </div>
    );
    const resultsPane = <div className={styles.results_pane}>{props.results()}</div>;
    // A workbook without scripts offers to write the first one
    const empty = (
        <>
            <span>No scripts yet</span>
            {onAddTab != null && (
                <Button variant={ButtonVariant.Primary} leadingVisual={PlusIcon} onClick={onAddTab} data-testid="console-new-script">New script</Button>
            )}
        </>
    );
    const sidebar = (hidden: boolean) => props.sidebar != null && (
        <aside className={classNames(styles.sidebar, hidden && styles.pane_hidden)} aria-label="Workbook details" data-testid="console-sidebar">
            {props.sidebar()}
        </aside>
    );
    return (
        <div className={styles.console} data-testid="workbook-console">
            <div className={styles.tab_bar}>
                <div className={styles.tabs} role="tablist" aria-label="Scripts">
                    {tabs.map(tab => {
                        const closable = onCloseTab != null && !tab.draft;
                        return (
                            // The button that closes the tab sits next to the tab, a button can't hold another one
                            <div key={tab.scriptKey} className={classNames(styles.tab, tab.scriptKey === activeTab && styles.tab_active)}>
                                <button
                                    type="button"
                                    role="tab"
                                    className={classNames(styles.tab_label, closable && styles.tab_label_closable)}
                                    aria-selected={tab.scriptKey === activeTab}
                                    title={tab.label}
                                    data-testid="console-tab"
                                    data-script-key={tab.scriptKey}
                                    onClick={() => onSelectTab(tab.scriptKey)}
                                >
                                    {tab.label}
                                </button>
                                {closable && (
                                    <button
                                        type="button"
                                        className={styles.tab_close}
                                        aria-label={`Delete ${tab.label}`}
                                        title="Delete script"
                                        data-testid="console-close-tab"
                                        onClick={() => onCloseTab(tab.scriptKey)}
                                    >
                                        <XIcon size={12} />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
                {onAddTab != null && (
                    <IconButton size={ButtonSize.Small} variant={ButtonVariant.Invisible} className={styles.add_tab}
                        aria-label="Add script" data-testid="console-add-script" onClick={onAddTab}>
                        <PlusIcon size={14} />
                    </IconButton>
                )}
            </div>
            {compact ? (
                // The panes stay mounted while hidden, the editor keeps its state when the results show
                <div className={styles.body_compact}>
                    <div className={styles.pane_switch}>
                        <SegmentedControl aria-label="Pane" data-testid="console-pane-switch" fullWidth
                            size={SegmentedControlSize.Small} onChange={index => setPane(panes[index][0])}>
                            {panes.map(([value, label]) => (
                                <SegmentedControl.Button key={value} selected={pane === value} data-pane={value}>{label}</SegmentedControl.Button>
                            ))}
                        </SegmentedControl>
                    </div>
                    {activeTab == null ? (
                        <div className={classNames(styles.empty, pane === ConsolePane.Sidebar && styles.pane_hidden)} data-testid="console-empty">{empty}</div>
                    ) : <>
                        <main className={classNames(styles.main, pane !== ConsolePane.Editor && styles.pane_hidden)}>{editorPane}</main>
                        <main className={classNames(styles.main, pane !== ConsolePane.Results && styles.pane_hidden)}>{resultsPane}</main>
                    </>}
                    {sidebar(pane !== ConsolePane.Sidebar)}
                </div>
            ) : (
                <div className={styles.body}>
                    <main className={styles.main}>
                        {activeTab == null ? (
                            <div className={styles.empty} data-testid="console-empty">{empty}</div>
                        ) : (
                            <VerticalSplit
                                className={styles.split}
                                defaultRatio={0.5}
                                minFirstSize={80}
                                minSecondSize={80}
                                separatorLabel="Resize editor and results"
                                first={editorPane}
                                second={resultsPane}
                            />
                        )}
                    </main>
                    {sidebar(false)}
                </div>
            )}
        </div>
    );
}
