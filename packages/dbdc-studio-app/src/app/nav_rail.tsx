import * as React from 'react';
import * as styles from './nav_rail.module.css';
import symbols from '@akohn/dashql-svg-symbols';

import { useLocation, useNavigate } from 'react-router-dom';
import { Tooltip } from '@akohn/dashql-react/components/tooltip';
import { WORKBOOK_PATH, SELECT_WORKBOOK, useRouteContext, useRouterNavigate } from './router.js';
import { WorkbookViewMode, useWorkbookViewMode } from '../workbook/workbook_view_mode.js';
import { classNames } from '@akohn/dashql-react/dom/classnames';
import { useAppConfig, useAppReconfigure } from '../config/app_config.js';
import { RAIL_PAGES, servicePath, type RailGroup, type RailPage } from './rail_pages.js';
import { useLastWorkbook } from './last_workbook.js';

/// Is the pathname a page of the workspace, the workbooks and their connections?
export function isWorkspacePath(pathname: string): boolean {
    return pathname === '/' || pathname.startsWith('/workbooks/');
}

/// The workbook of the route, else the one that the workspace showed last (on a service page)
function useCurrentWorkbook(): string | null {
    const route = useRouteContext();
    const lastWorkbook = useLastWorkbook();
    return route.workbookId ?? lastWorkbook;
}

/// Open the console of the current workbook, leaving the shell
export function useOpenWorkbench(): () => void {
    const workbookId = useCurrentWorkbook();
    const navigate = useRouterNavigate();
    const { setMode } = useWorkbookViewMode();
    return React.useCallback(() => {
        setMode(WorkbookViewMode.Console);
        navigate(workbookId == null
            ? { type: WORKBOOK_PATH, value: null }
            : { type: SELECT_WORKBOOK, value: workbookId });
    }, [navigate, workbookId, setMode]);
}

/// Open the shell of the current workbook
function useOpenShell(): (() => void) | null {
    const navigate = useRouterNavigate();
    const { setMode } = useWorkbookViewMode();
    const workbookId = useCurrentWorkbook();
    const openShell = React.useCallback(() => {
        if (workbookId == null) return;
        setMode(WorkbookViewMode.Shell);
        navigate({ type: SELECT_WORKBOOK, value: workbookId });
    }, [navigate, workbookId, setMode]);
    return workbookId == null ? null : openShell;
}

/// Is the rail wide, showing the labels of its buttons? Persisted in the app settings.
export function useNavRailWide(): [boolean, () => void] {
    const config = useAppConfig();
    const reconfigure = useAppReconfigure();
    const wide = config?.settings?.navRailWide ?? false;
    const toggle = React.useCallback(() => {
        reconfigure(value => value == null ? null : {
            ...value,
            settings: { ...value.settings, navRailWide: !value.settings?.navRailWide },
        });
    }, [reconfigure]);
    return [wide, toggle];
}

type NavRailButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
    label: string;
    active?: boolean;
    /// Show the label next to the icon instead of in a tooltip
    wide: boolean;
    ref?: React.Ref<HTMLButtonElement>;
    children: React.ReactNode;
};

/// An icon button of the rail, labeled by a tooltip or, in the wide rail, by its label
export const NavRailButton = ({ label, active, wide, className, children, ...props }: NavRailButtonProps) => {
    const button = (
        <button
            {...props}
            type="button"
            className={classNames(styles.button, className, { [styles.active]: active, [styles.button_wide]: wide })}
            aria-label={props['aria-label'] ?? label}
        >
            {children}
            {wide && <span className={styles.button_label}>{label}</span>}
        </button>
    );
    return wide ? button : <Tooltip type="label" direction="e" text={label}>{button}</Tooltip>;
};

/// An icon of the rail from the svg sprite
const NavRailIcon = (props: { icon: string }) => (
    <svg width="16px" height="16px" aria-hidden="true">
        <use xlinkHref={`${symbols}#${props.icon}`} />
    </svg>
);

/// A page of the rail as the rail and the drawer of a compact window show it
export interface RailEntry {
    key: string;
    label: string;
    icon: string;
    /// Is the page a mock with fake data?
    mock: boolean;
    active: boolean;
    /// The id of a service page, `data-rail-page` of its button
    servicePage: string | null;
    open: () => void;
}

/// A group of the rail with its entries
export interface RailEntryGroup extends Omit<RailGroup, 'pages'> {
    entries: RailEntry[];
}

/// The pages of the rail in their groups. The shell needs a workbook, without one it isn't listed.
export function useRailEntries(): RailEntryGroup[] {
    const location = useLocation();
    const navigateTo = useNavigate();
    const { mode } = useWorkbookViewMode();
    const openWorkbench = useOpenWorkbench();
    const openShell = useOpenShell();
    const onWorkbookPath = isWorkspacePath(location.pathname);
    const shellActive = onWorkbookPath && mode === WorkbookViewMode.Shell;
    const workspaceActive = onWorkbookPath && !shellActive;
    const entryOf = (page: RailPage): RailEntry | null => {
        switch (page.type) {
            case 'workspace':
                return { key: 'workspace', label: 'Workbooks', icon: 'compose_24', mock: false, active: workspaceActive, servicePage: null, open: openWorkbench };
            case 'shell':
                return openShell == null ? null
                    : { key: 'shell', label: 'Shell', icon: 'command_palette_24', mock: false, active: shellActive, servicePage: null, open: openShell };
            case 'service': {
                const path = servicePath(page.page.id);
                return {
                    key: page.page.id,
                    label: page.page.label,
                    icon: page.page.icon,
                    mock: page.page.mock,
                    active: location.pathname === path || location.pathname.startsWith(`${path}/`),
                    servicePage: page.page.id,
                    open: () => navigateTo(path),
                };
            }
        }
    };
    return RAIL_PAGES.map(group => ({ title: group.title, bottom: group.bottom, entries: group.pages.flatMap(page => entryOf(page) ?? []) }));
}

/// The pages of the rail in their groups, with a separator between the groups.
/// `bottom` picks the groups at the bottom of the rail, the admin, instead of the ones at the top.
/// `groups` limits the rail to its first groups, the compact chrome shows the pages of the workspace only.
export const NavRailPages = (props: { wide: boolean; groups?: number; bottom?: boolean }): React.ReactElement => {
    const entries = useRailEntries().filter(group => (group.bottom ?? false) === (props.bottom ?? false));
    const groups = props.groups == null ? entries : entries.slice(0, props.groups);
    return (
        <>
            {groups.map((group, i) => (
                <React.Fragment key={i}>
                    {(i > 0 || props.bottom) && <div className={styles.separator} role="separator" />}
                    {props.bottom && props.wide && group.title != null && <div className={styles.group_title}>{group.title}</div>}
                    {group.entries.map(entry => (
                        <NavRailButton
                            key={entry.key}
                            label={entry.mock && !props.wide ? `${entry.label} (mock)` : entry.label}
                            wide={props.wide}
                            active={entry.active}
                            aria-current={entry.active ? 'page' : undefined}
                            data-rail-page={entry.servicePage ?? undefined}
                            onClick={entry.open}
                        >
                            <NavRailIcon icon={entry.icon} />
                        </NavRailButton>
                    ))}
                </React.Fragment>
            ))}
        </>
    );
};

/// The rail left of the page card that switches between the pages of the app.
/// The shell is a page of its own although it shows the current workbook.
/// The button at the bottom widens the rail to show the labels of the buttons.
export const NavRail = (): React.ReactElement => {
    const [wide, toggleWide] = useNavRailWide();
    return (
        // Electron excludes the buttons via the global no-drag rules
        <nav className={classNames(styles.rail, { [styles.rail_wide]: wide })} aria-label="Areas" data-electron-drag-region>
            <div className={styles.group}>
                <NavRailPages wide={wide} />
            </div>
            <div className={styles.group}>
                <NavRailPages wide={wide} bottom />
                {/* The button to widen the rail is no page, a separator keeps it apart from the admin */}
                <div className={styles.separator} role="separator" />
                {/* The octicons show the sidebar on the right, flipped it sits on the left like the rail */}
                <NavRailButton label={wide ? 'Collapse' : 'Expand'} wide={wide} aria-expanded={wide} onClick={toggleWide}>
                    <svg className={styles.icon_flipped} width="16px" height="16px" aria-hidden="true">
                        <use xlinkHref={`${symbols}#${wide ? 'sidebar_collapse_24' : 'sidebar_expand_24'}`} />
                    </svg>
                </NavRailButton>
            </div>
        </nav>
    );
};
