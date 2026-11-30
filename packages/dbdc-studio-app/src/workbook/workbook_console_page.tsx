// The page of a workbook: the workbench of the workbooks and connections next to the console. Trimmed from
// workbook/views/workbook_views_page.tsx of DashQL, DBDC Studio has the console only: no feed, prompt, dashboard,
// dataflow, clouds or attachments.
import * as React from 'react';
import * as styles from './workbook_console_page.module.css';

import { SymbolIcon } from '@akohn/dashql-react/components/symbol_icon';
import { ConnectionHealth, type ConnectionState } from '@akohn/dashql/platform/connections/connection_state';
import {
    isCloudPreview,
    scriptConnectionIds,
    type ModifyWorkbookScripts,
    type WorkbookScripts,
} from '@akohn/dashql/platform/workbook/workbook_scripts';
import { ButtonSize, ButtonVariant, IconButton } from '@akohn/dashql-react/components/button';
import { PanelResizeHandle } from '@akohn/dashql-react/components/panel_resize_handle';
import { useWorkbookExecution, useWorkbookShown } from '@akohn/dashql-react/hooks';
import { classNames } from '@akohn/dashql-react/dom/classnames';
import { COMPACT_WIDTH_QUERY, useMediaQuery } from '@akohn/dashql-react/dom/media_query';

import { WorkbookNavigationDrawer } from './navigation/workbook_navigation_drawer.js';
import { WorkbookWorkbenchSidebar } from './navigation/workbook_workbench_sidebar.js';
import { useWorkbenchHidden } from './navigation/workbench_hidden.js';
import { WorkbookConsole, type ConsoleRevealRequest } from './console/workbook_console.js';
import { WorkbookConnectionAttentionContext } from './connections/workbook_connection_attention.js';
import { WorkbookConnectionButtons } from './views/workbook_connection_buttons.js';
import { WorkbookExecutionControls, useSkippedRunAttention, type WorkbookExecutionTarget } from './views/workbook_execution_controls.js';
import { useSelectedScriptKey } from './scripts/script_selection.js';
import { WorkbookErrors } from './scripts/workbook_errors.js';
import { WorkbookReadOnlyContext } from './workbook_read_only.js';
import { ConnectionOverviewPage } from '../connections/connection_overview_page.js';
import { CompactChrome } from '../app/compact_chrome.js';

// The octicons show the sidebar on the right, flipped it sits on the left like the workbench
const CollapseSidebarIcon = SymbolIcon('sidebar_collapse_16');
const ExpandSidebarIcon = SymbolIcon('sidebar_expand_16');
/// The width of the workbench sidebar in pixels, the handle next to it resizes it
const SIDEBAR_DEFAULT_WIDTH = 276;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 560;

/// The line between two groups of the bar
const BarSeparator = ({ className }: { className?: string }) => (
    <div className={classNames(styles.bar_separator, className)} role="separator" aria-orientation="vertical" data-testid="workbook-bar-separator" />
);

interface Props {
    workbookScripts: WorkbookScripts;
    modifyWorkbookScripts: ModifyWorkbookScripts;
    /// The connection that the next script of the workbook runs on
    connection: ConnectionState | null;
    /// The connections that the scripts of the workbook run on
    scriptConnections: ReadonlyMap<string, ConnectionState>;
}

/// The page of a workbook. Memoized: the workbook page renders again with a change of any connection, the page only
/// when its props change.
export const WorkbookConsolePage = React.memo(function WorkbookConsolePage(props: Props): React.ReactElement {
    const { workbookScripts, modifyWorkbookScripts, scriptConnections } = props;
    const workbookId = workbookScripts.workbookId;
    const [navigationDrawerOpen, setNavigationDrawerOpen] = React.useState(false);
    const closeNavigationDrawer = React.useCallback(() => setNavigationDrawerOpen(false), []);
    const [sidebarWidth, setSidebarWidth] = React.useState(SIDEBAR_DEFAULT_WIDTH);
    // The overview of a connection that takes the place of the console
    const [overviewConnectionId, setOverviewConnectionId] = React.useState<string | null>(null);
    const closeOverview = React.useCallback(() => setOverviewConnectionId(null), []);
    React.useEffect(() => setOverviewConnectionId(null), [workbookId]);
    // The toggle of the bar hides the workbench. It stays mounted while hidden and keeps its folders and sections.
    const [sidebarHidden, setSidebarHidden] = useWorkbenchHidden(workbookId);
    const navigationDrawerTriggerRef = React.useRef<HTMLButtonElement>(null);
    const compact = useMediaQuery(COMPACT_WIDTH_QUERY);

    // A run takes every connection that a script runs on. A connection that is connecting holds the run.
    const runConnections = scriptConnectionIds(workbookScripts).flatMap(connectionId => scriptConnections.get(connectionId) ?? []);
    const barConnections = workbookScripts.connectionIds.flatMap(connectionId => scriptConnections.get(connectionId) ?? []);
    const connectionAttention = React.useContext(WorkbookConnectionAttentionContext);
    const scriptConnectionsIdle = runConnections.length > 0 && runConnections.every(connection =>
        connection.connectionHealth !== ConnectionHealth.CONNECTING && (connection.queriesActiveOrdered?.length ?? 0) === 0);
    const execution = useWorkbookExecution(workbookId);
    // The workbook shows the stored results of its scripts once it is shown
    useWorkbookShown(workbookId);
    useSkippedRunAttention(workbookId, execution);

    // The greeter has nothing to run until a script promotes its workbook
    const ephemeral = workbookScripts.ephemeral;
    const preview = isCloudPreview(workbookScripts);
    // The console runs its selected script with what it needs
    const selectedScriptKey = useSelectedScriptKey(workbookId);
    const scriptIndex = selectedScriptKey != null ? workbookScripts.scriptKeys.indexOf(selectedScriptKey) : -1;
    const scriptFile = workbookScripts.scriptOrder[scriptIndex];
    const executionTarget = React.useMemo<WorkbookExecutionTarget | null>(
        () => scriptFile == null ? null : { index: scriptIndex, fileName: scriptFile },
        [scriptIndex, scriptFile],
    );

    // A script opened in the workbench or named by an error of the run shows as the active tab
    const [revealRequest, setRevealRequest] = React.useState<ConsoleRevealRequest | null>(null);
    const showScript = React.useCallback((scriptKey: number) => {
        setOverviewConnectionId(null);
        setRevealRequest({ scriptKey });
    }, []);
    const scriptRefs = workbookScripts.scriptRefs;
    const showScriptOfFile = React.useCallback((fileName: string) => {
        const scriptKey = scriptRefs[fileName]?.scriptId;
        if (scriptKey != null) showScript(scriptKey);
    }, [scriptRefs, showScript]);
    const openScript = React.useCallback((openedWorkbookId: string, fileName: string) => {
        if (openedWorkbookId === workbookId) showScriptOfFile(fileName);
    }, [workbookId, showScriptOfFile]);

    const overviewActive = overviewConnectionId != null;
    const connectionsShown = barConnections.length > 0;
    const executionShown = !ephemeral || workbookScripts.scriptOrder.length > 0;
    const workbench = (closeAfterSelection: boolean) => (
        <WorkbookWorkbenchSidebar
            workbookScripts={workbookScripts}
            closeAfterSelection={closeAfterSelection ? closeNavigationDrawer : undefined}
            openOverviewId={overviewConnectionId}
            onOpenOverview={setOverviewConnectionId}
            onOpenScript={openScript}
        />
    );

    return (
        <WorkbookReadOnlyContext.Provider value={preview}>
            <div
                className={classNames(styles.page, sidebarHidden && styles.page_sidebar_hidden)}
                style={{ '--workbook_navigation_sidebar_width': `${sidebarWidth}px` } as React.CSSProperties}
            >
                <aside className={styles.navigation_sidebar}>
                    {workbench(false)}
                </aside>
                <PanelResizeHandle
                    className={styles.navigation_sidebar_separator}
                    size={sidebarWidth}
                    minSize={SIDEBAR_MIN_WIDTH}
                    maxSize={SIDEBAR_MAX_WIDTH}
                    onResize={setSidebarWidth}
                    label="Resize workbench and workbook"
                />
                <main className={styles.body_container} id="workbook-body">
                    <div className={styles.content_container}>
                        {overviewActive ? (
                            <ConnectionOverviewPage connectionId={overviewConnectionId} onClose={closeOverview} />
                        ) : (
                            <WorkbookConsole
                                workbookScripts={workbookScripts}
                                modifyWorkbookScripts={modifyWorkbookScripts}
                                scriptConnections={scriptConnections}
                                connection={props.connection}
                                revealRequest={revealRequest}
                            />
                        )}
                    </div>
                </main>
                {compact && (
                    <CompactChrome
                        className={styles.compact_chrome}
                        workbookId={workbookId}
                        onOpenDrawer={() => setNavigationDrawerOpen(true)}
                        drawerLabel="Open workbook workbench"
                        drawerTriggerRef={navigationDrawerTriggerRef}
                    />
                )}
                <header className={styles.view_bar} data-workbook-bar>
                    <div className={styles.bar_group} role="group" aria-label="Workbench" data-testid="workbook-workbench-group">
                        <IconButton
                            className={styles.sidebar_toggle}
                            size={ButtonSize.Small}
                            variant={ButtonVariant.Invisible}
                            aria-label={sidebarHidden ? 'Show workbench' : 'Hide workbench'}
                            aria-expanded={!sidebarHidden}
                            data-testid="workbench-toggle"
                            onClick={() => setSidebarHidden(!sidebarHidden)}
                        >
                            {sidebarHidden ? <ExpandSidebarIcon size={16} /> : <CollapseSidebarIcon size={16} />}
                        </IconButton>
                    </div>
                    {/* A connection overview is not part of the workbook, its controls are hidden */}
                    {!overviewActive && <>
                        {executionShown && <BarSeparator className={styles.start_separator} />}
                        {executionShown && (
                            <div className={styles.execution_controls} role="group" aria-label="Execution" data-testid="workbook-execution-group">
                                <WorkbookExecutionControls
                                    workbookId={workbookId}
                                    target={executionTarget}
                                    execution={execution}
                                    startable={scriptConnectionsIdle && workbookScripts.scriptOrder.length > 0}
                                    showScript={showScriptOfFile}
                                />
                                <WorkbookErrors
                                    workbookId={workbookId}
                                    scriptKeys={workbookScripts.scriptKeys}
                                    showScript={showScript}
                                />
                            </div>
                        )}
                        <div className={styles.bar_end}>
                            {connectionsShown && (
                                <div className={classNames(styles.bar_group, styles.connections_group)} role="group" aria-label="Connections" data-testid="workbook-connections-group">
                                    <WorkbookConnectionButtons connections={barConnections} attention={connectionAttention?.active === true} />
                                </div>
                            )}
                        </div>
                    </>}
                </header>
                {navigationDrawerOpen && (
                    <WorkbookNavigationDrawer open onClose={closeNavigationDrawer} returnFocusRef={navigationDrawerTriggerRef}>
                        {workbench(true)}
                    </WorkbookNavigationDrawer>
                )}
            </div>
        </WorkbookReadOnlyContext.Provider>
    );
});
