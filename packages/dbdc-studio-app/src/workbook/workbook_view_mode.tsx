import * as React from 'react';

import { useLocation, useNavigate } from 'react-router-dom';

/// How a workbook is shown. DBDC Studio has the console of DashQL and its shell, not the feed, the dashboard and the
/// dataflow.
export enum WorkbookViewMode {
    Shell = 1,
    /// The scripts as tabs, the editor of one over its results, like the console of a database service. A workbook
    /// opens in it.
    Console = 4,
}

/// The view mode that a workbook opens in, always the console. The name that a workbook file stores (`defaultView`)
/// names a view of DashQL.
export function viewModeOfDefaultView(_view: string | null | undefined): WorkbookViewMode {
    return WorkbookViewMode.Console;
}

/// Does a workbook open in a view mode? The console, not the shell.
export function isDefaultViewMode(mode: WorkbookViewMode): boolean {
    return mode === WorkbookViewMode.Console;
}

/// The name of the default view of a view mode, null for the console
export function defaultViewOfViewMode(_mode: WorkbookViewMode): string | null {
    return null;
}

/// Does the URL name a view? A link that names one opens in it, not in the default view of the workbook.
export function searchNamesView(search: string): boolean {
    return new URLSearchParams(search).has('view');
}

/// The views that are part of the URL, as the value of the `view` query parameter. The console is the view without one.
const VIEW_PARAMETERS: [WorkbookViewMode, string][] = [];

export interface WorkbookViewModeContextValue {
    mode: WorkbookViewMode;
    setMode: (mode: WorkbookViewMode) => void;
}
const WORKBOOK_VIEW_MODE_CTX = React.createContext<WorkbookViewModeContextValue | null>(null);
export const useWorkbookViewMode = () => React.useContext(WORKBOOK_VIEW_MODE_CTX)!;

/// The view of the `view` query parameter, the console if the view is unknown
export function workbookViewModeFromSearch(search: string): WorkbookViewMode {
    const value = new URLSearchParams(search).get('view');
    const view = VIEW_PARAMETERS.find(([, parameter]) => parameter === value);
    return view != null ? view[0] : WorkbookViewMode.Console;
}

export function workbookViewSearch(search: string, mode: WorkbookViewMode): string {
    const params = new URLSearchParams(search);
    const view = VIEW_PARAMETERS.find(([m]) => m === mode);
    if (view != null) params.set('view', view[1]);
    else params.delete('view');
    const next = params.toString();
    return next ? `?${next}` : '';
}

export function workbookViewNavigation(
    location: { pathname: string; search: string; hash: string; state: unknown },
    mode: WorkbookViewMode,
) {
    return {
        to: {
            pathname: location.pathname,
            search: workbookViewSearch(location.search, mode),
            hash: location.hash,
        },
        options: { replace: true as const, state: location.state },
    };
}

/// Is a view mode part of the URL?
function inSearch(mode: WorkbookViewMode): boolean {
    return VIEW_PARAMETERS.some(([m]) => m === mode);
}

/// The view mode of the workbook, the console or the shell. The shell is a state of the app that a view in the URL
/// closes.
export const WorkbookViewModeProvider: React.FC<React.PropsWithChildren> = (props: React.PropsWithChildren) => {
    const location = useLocation();
    const navigate = useNavigate();

    const [shellOpen, setShellOpen] = React.useState(false);
    const requested = workbookViewModeFromSearch(location.search);
    const mode = inSearch(requested) ? requested : shellOpen ? WorkbookViewMode.Shell : WorkbookViewMode.Console;
    const setMode = React.useCallback((next: WorkbookViewMode) => {
        setShellOpen(next === WorkbookViewMode.Shell);
        const navigation = workbookViewNavigation(location, next);
        if (navigation.to.search !== location.search) navigate(navigation.to, navigation.options);
    }, [location, navigate]);
    const workbookViewModeValue = React.useMemo<WorkbookViewModeContextValue>(() => ({ mode, setMode }), [mode, setMode]);

    // The fallback to the console keeps the rest of the current location
    const showWorkbookInUrl = React.useEffectEvent(() => {
        const navigation = workbookViewNavigation(location, WorkbookViewMode.Console);
        navigate(navigation.to, navigation.options);
    });
    React.useEffect(() => {
        const parameter = new URLSearchParams(location.search).get('view');
        if (parameter == null) return;
        // An unknown view falls back to the console, also in the URL, a known one closes the shell
        if (!inSearch(workbookViewModeFromSearch(location.search))) {
            showWorkbookInUrl();
        } else {
            setShellOpen(false);
        }
    }, [location.search]);

    return (
        <WORKBOOK_VIEW_MODE_CTX.Provider value={workbookViewModeValue}>
            {props.children}
        </WORKBOOK_VIEW_MODE_CTX.Provider>
    );
};
