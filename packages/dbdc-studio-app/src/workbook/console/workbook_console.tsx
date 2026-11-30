import * as React from 'react';
import * as styles from './workbook_console.module.css';
import type { EditorView } from '@codemirror/view';

import { useOptionalRuntime, useScriptReferences } from '@akohn/dashql-react/hooks';
import { useScriptModel } from '@akohn/dashql-react/models/script_model';
import type { ConnectionState } from '@akohn/dashql/platform/connections/connection_state';
import { scriptDisplayName } from '@akohn/dashql/platform/workbook/script_types';
import type { ModifyWorkbookScripts, WorkbookScripts } from '@akohn/dashql/platform/workbook/workbook_scripts';
import { ScriptEntryHeader } from '../feed/script_entry_header.js';
import { createScriptAction } from '../scripts/script_creation.js';
import { ScriptEditor } from '../scripts/script_editor.js';
import { deleteScript, useScriptSelection, useSelectedScriptKey } from '../scripts/script_selection.js';
import { useWorkbookReadOnly } from '../workbook_read_only.js';
import { ConsoleLayout, type ConsoleTab } from './console_layout.js';
import { SqlKeyBar } from '../editor/sql_key_bar.js';
import { ConsoleResults } from './console_results.js';


/// A script that the console shows, a new request shows it again
export interface ConsoleRevealRequest {
    scriptKey: number;
}

export interface WorkbookConsoleProps {
    workbookScripts: WorkbookScripts;
    modifyWorkbookScripts: ModifyWorkbookScripts;
    /// The connections that the scripts run on
    scriptConnections: ReadonlyMap<string, ConnectionState>;
    /// The connection that the next script runs on
    connection: ConnectionState | null;
    /// A script to show, e.g. one that the prompt created: its tab becomes the active one
    revealRequest?: ConsoleRevealRequest | null;
}

/// The console of a workbook: a tab per script, the active tab is the selected script of the workbook. The editor of
/// the script shows over the results of its latest query. DBDC Studio leaves out the sidebar of DashQL with the inputs
/// and the attachments of the workbook.
export function WorkbookConsole(props: WorkbookConsoleProps): React.ReactElement {
    const { workbookScripts, modifyWorkbookScripts, scriptConnections } = props;
    const workbookId = workbookScripts.workbookId;
    const selection = useScriptSelection();
    const selectedKey = useSelectedScriptKey(workbookId);
    const { scriptOrder, scriptKeys } = workbookScripts;
    const tabs = React.useMemo<ConsoleTab[]>(() => scriptOrder.flatMap((fileName, index) => {
        const scriptKey = scriptKeys[index];
        return scriptKey == null ? [] : [{ scriptKey, label: scriptDisplayName(fileName) }];
    }), [scriptOrder, scriptKeys]);
    const selectTab = React.useCallback((scriptKey: number) => selection.select(workbookId, scriptKey), [selection, workbookId]);
    // A script that the prompt appended becomes the active tab
    const revealRequest = props.revealRequest;
    React.useEffect(() => {
        if (revealRequest != null) selection.select(workbookId, revealRequest.scriptKey);
    }, [revealRequest, selection, workbookId]);

    // A read-only workbook adds no scripts and runs none
    const readOnly = useWorkbookReadOnly();
    // A created script is selected, its editor takes the focus once it is there
    const focusScript = React.useRef<number | null>(null);
    const addTab = React.useCallback(() => {
        const outcome = modifyWorkbookScripts(createScriptAction(workbookScripts, {}));
        if (!outcome.ok || typeof outcome.id !== 'number') return;
        focusScript.current = outcome.id;
        selection.select(workbookId, outcome.id);
    }, [modifyWorkbookScripts, workbookScripts, selection, workbookId]);
    // A workbook always shows a tab: a new workbook, or one whose last script was deleted, gets an empty script. Not
    // the greeter, its first script would promote it, and not a read-only workbook. The runtime holds the scripts as
    // they are now, a second run of the effect before the render, e.g. in strict mode, sees the created script.
    const runtime = useOptionalRuntime();
    const needsFirstScript = !readOnly && !workbookScripts.ephemeral && scriptOrder.length === 0;
    React.useEffect(() => {
        if (!needsFirstScript || runtime == null) return;
        runtime.flush();
        const live = runtime.store.get('workbook', workbookId) as WorkbookScripts | null;
        if (live == null || live.ephemeral || live.scriptOrder.length > 0) return;
        const outcome = runtime.dispatch({ workbook: workbookId }, createScriptAction(live, {}));
        if (outcome.ok && typeof outcome.id === 'number') selection.select(workbookId, outcome.id);
    }, [needsFirstScript, runtime, selection, workbookId]);

    const model = useScriptModel(workbookId, selectedKey);
    const scriptKey = model?.script.scriptKey ?? null;
    const references = useScriptReferences(workbookId, scriptKey);
    const [editorView, setEditorView] = React.useState<EditorView | null>(null);
    React.useEffect(() => {
        if (editorView == null || focusScript.current == null || focusScript.current !== scriptKey) return;
        focusScript.current = null;
        editorView.focus();
    }, [editorView, scriptKey]);
    const removeScript = React.useCallback((script: { fileName: string }) => {
        deleteScript(selection, workbookScripts, modifyWorkbookScripts, script.fileName);
    }, [selection, workbookScripts, modifyWorkbookScripts]);

    return (
        <ConsoleLayout
            tabs={tabs}
            activeTab={scriptKey}
            onSelectTab={selectTab}
            // A run of the script shows its results on a compact window
            runKey={model?.query?.queryId ?? null}
            onAddTab={readOnly ? undefined : addTab}
            header={() => scriptKey != null && (
                // The entry header hides its optional controls when it gets narrow
                <div className={styles.header_container}>
                    <ScriptEntryHeader
                        workbookScripts={workbookScripts}
                        modifyWorkbookScripts={modifyWorkbookScripts}
                        scriptKey={scriptKey}
                        scriptConnections={scriptConnections}
                        scriptReferences={references}
                        editorView={editorView}
                        onDelete={removeScript}
                        // The script runs from the bar of the workbook, with what it needs
                        execute={false}
                        className={styles.header}
                    />
                </div>
            )}
            editor={() => scriptKey != null && (
                <ScriptEditor
                    key={scriptKey}
                    workbookId={workbookId}
                    scriptKey={scriptKey}
                    className={styles.editor}
                    setView={setEditorView}
                    onNavigateToScript={selectTab}
                />
            )}
            results={() => model != null && <ConsoleResults model={model} />}
            keyBar={() => scriptKey != null && (
                <SqlKeyBar editor={editorView} onRun={readOnly || model == null ? undefined : () => void model.run()} />
            )}
        />
    );
}

