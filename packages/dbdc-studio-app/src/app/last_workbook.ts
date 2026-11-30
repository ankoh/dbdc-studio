// The workbook that the workspace showed last. The service pages have no workbook in their route, the Workbooks and
// Shell buttons of the rail open this one from there.
import * as React from 'react';

let lastWorkbookId: string | null = null;
const listeners = new Set<() => void>();

/// Remember the workbook that the workspace shows
export function setLastWorkbook(workbookId: string | null): void {
    if (workbookId == null || workbookId === lastWorkbookId) return;
    lastWorkbookId = workbookId;
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/// The workbook that the workspace showed last, null before it showed one
export function useLastWorkbook(): string | null {
    return React.useSyncExternalStore(subscribe, () => lastWorkbookId, () => null);
}
