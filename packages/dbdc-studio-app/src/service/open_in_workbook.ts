// Open SQL of a service page in the workbook that the workspace showed last, as a new script of its console
import * as React from 'react';
import { useOptionalRuntime } from '@akohn/dashql-react/hooks';
import type { WorkbookScripts } from '@akohn/dashql/platform/workbook/workbook_scripts';

import { useLastWorkbook } from '../app/last_workbook.js';
import { SELECT_WORKBOOK, useRouterNavigate } from '../app/router.js';
import { createScriptAction } from '../workbook/scripts/script_creation.js';

/// Add a script with the text to the last workbook and show it, null while there is no workbook
export function useOpenInWorkbook(): ((text: string) => void) | null {
    const runtime = useOptionalRuntime();
    const workbookId = useLastWorkbook();
    const navigate = useRouterNavigate();
    const open = React.useCallback((text: string) => {
        if (runtime == null || workbookId == null) return;
        const workbook = runtime.store.get('workbook', workbookId) as WorkbookScripts | null;
        if (workbook == null) return;
        runtime.dispatch({ workbook: workbookId }, createScriptAction(workbook, { text }));
        navigate({ type: SELECT_WORKBOOK, value: workbookId });
    }, [runtime, workbookId, navigate]);
    return runtime == null || workbookId == null ? null : open;
}
