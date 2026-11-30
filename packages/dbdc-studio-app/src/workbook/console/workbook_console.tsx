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
import { randomScriptName } from '../scripts/script_name.js';
import { ScriptEditor } from '../scripts/script_editor.js';
import { deleteScript, useScriptSelection, useSelectedScriptKey } from '../scripts/script_selection.js';
import { useWorkbookReadOnly } from '../workbook_read_only.js';
import { ConsoleLayout, type ConsoleTab } from './console_layout.js';
import { SqlKeyBar } from '../editor/sql_key_bar.js';
import { ConsoleResults } from './console_results.js';


/// The key of the tab of the draft script, no script has it
const DRAFT_TAB = -1;
/// The React key of the editor of the draft of a workbook, the script that the draft creates keeps it and with it the
/// editor. The next greeter has another workbook and another editor.
const draftEditorKey = (workbookId: string) => `draft:${workbookId}`;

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
    // A read-only workbook adds no scripts and runs none
    const readOnly = useWorkbookReadOnly();
    // The greeter shows a draft of its first script, a script would promote its workbook. The first change of the draft
    // creates the script under the name of the draft.
    const draft = !readOnly && workbookScripts.ephemeral && scriptOrder.length === 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- every greeter names its draft anew
    const draftName = React.useMemo(() => randomScriptName(), [workbookId]);
    const tabs = React.useMemo<ConsoleTab[]>(() => draft
        ? [{ scriptKey: DRAFT_TAB, label: draftName, draft: true }]
        : scriptOrder.flatMap((fileName, index) => {
            const scriptKey = scriptKeys[index];
            return scriptKey == null ? [] : [{ scriptKey, label: scriptDisplayName(fileName) }];
        }), [draft, draftName, scriptOrder, scriptKeys]);
    const selectTab = React.useCallback((scriptKey: number) => selection.select(workbookId, scriptKey), [selection, workbookId]);
    // A script that the prompt appended becomes the active tab
    const revealRequest = props.revealRequest;
    React.useEffect(() => {
        if (revealRequest != null) selection.select(workbookId, revealRequest.scriptKey);
    }, [revealRequest, selection, workbookId]);

    // A created script is selected, its editor takes the focus once it is there
    const focusScript = React.useRef<number | null>(null);
    const addTab = React.useCallback(() => {
        const outcome = modifyWorkbookScripts(createScriptAction(workbookScripts, {}));
        if (!outcome.ok || typeof outcome.id !== 'number') return;
        focusScript.current = outcome.id;
        selection.select(workbookId, outcome.id);
    }, [modifyWorkbookScripts, workbookScripts, selection, workbookId]);
    // The first change of the draft creates its script, which takes over the editor of the draft and its focus
    const [draftScriptKey, setDraftScriptKey] = React.useState<number | null>(null);
    const createFromDraft = React.useCallback((text: string) => {
        const outcome = modifyWorkbookScripts(createScriptAction(workbookScripts, { text, base: draftName }));
        if (!outcome.ok || typeof outcome.id !== 'number') return;
        setDraftScriptKey(outcome.id);
        selection.select(workbookId, outcome.id);
    }, [modifyWorkbookScripts, workbookScripts, draftName, selection, workbookId]);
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

    const model = useScriptModel(workbookId, draft ? null : selectedKey);
    const scriptKey = model?.script.scriptKey ?? null;
    const references = useScriptReferences(workbookId, scriptKey);
    const [editorView, setEditorView] = React.useState<EditorView | null>(null);
    React.useEffect(() => {
        // The view of the editor that the new one replaces is destroyed and no longer in the document
        if (editorView == null || !editorView.dom.isConnected || focusScript.current == null || focusScript.current !== scriptKey) return;
        focusScript.current = null;
        editorView.focus();
    }, [editorView, scriptKey]);
    const removeScript = React.useCallback((script: { fileName: string }) => {
        deleteScript(selection, workbookScripts, modifyWorkbookScripts, script.fileName);
    }, [selection, workbookScripts, modifyWorkbookScripts]);
    // The button of a tab deletes its script like the menu of the header. The last script of a workbook makes way for
    // an empty one.
    const closeTab = React.useCallback((closedKey: number) => {
        const fileName = scriptOrder[scriptKeys.indexOf(closedKey)];
        if (fileName != null) removeScript({ fileName });
    }, [scriptOrder, scriptKeys, removeScript]);

    return (
        <ConsoleLayout
            tabs={tabs}
            activeTab={draft ? DRAFT_TAB : scriptKey}
            onSelectTab={selectTab}
            // A run of the script shows its results on a compact window
            runKey={model?.query?.queryId ?? null}
            onAddTab={readOnly ? undefined : addTab}
            onCloseTab={readOnly ? undefined : closeTab}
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
            editor={() => (draft || scriptKey != null) && (
                <ScriptEditor
                    key={draft || scriptKey === draftScriptKey ? draftEditorKey(workbookId) : scriptKey}
                    workbookId={workbookId}
                    scriptKey={draft ? null : scriptKey}
                    onDraftChange={draft ? createFromDraft : undefined}
                    className={styles.editor}
                    setView={setEditorView}
                    onNavigateToScript={selectTab}
                />
            )}
            results={() => model != null && <ConsoleResults model={model} />}
            keyBar={() => (draft || scriptKey != null) && (
                <SqlKeyBar editor={editorView} onRun={readOnly || model == null ? undefined : () => void model.run()} />
            )}
        />
    );
}

