// The dark chrome at the top of a compact window, in place of the stripe and the rail (narrow_layouts.md of DashQL):
// the drawer of the page, the pages of the workspace, More with the service pages, and the overlays of the stripe.
import * as React from 'react';
import * as styles from './compact_chrome.module.css';
import symbols from '@akohn/dashql-svg-symbols';

import { useLocation, useNavigate } from 'react-router-dom';
import { IconButton, ButtonVariant } from '@akohn/dashql-react/components/button';
import { ThreeBarsIcon } from '@akohn/dashql-react/components/symbol_icon';
import { Sheet } from '@akohn/dashql-react/components/sheet';
import * as ActionList from '@akohn/dashql-react/components/action_list';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { DETACHED_NAV_BAR_ACTIONS, NavBarActions } from './navbar.js';
import { NavRailPages } from './nav_rail.js';
import { RAIL_PAGES, servicePath, type ServicePageInfo } from './rail_pages.js';

interface Props {
    /// The workbook of the page, the Client overlay shows its queries
    workbookId: string | null;
    /// Open the drawer of the page, none without a drawer
    onOpenDrawer?: () => void;
    /// The label of the drawer button
    drawerLabel?: string;
    drawerTriggerRef?: React.Ref<HTMLButtonElement>;
    className?: string;
}

/// The service pages of the rail, by their groups
const SERVICE_GROUPS: ServicePageInfo[][] = RAIL_PAGES
    .map(group => group.flatMap(page => page.type === 'service' ? [page.page] : []))
    .filter(group => group.length > 0);

/// More: the service pages that the compact chrome has no room for, in a sheet
function MorePages(): React.ReactElement {
    const [open, setOpen] = React.useState(false);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    const location = useLocation();
    const navigate = useNavigate();
    const active = SERVICE_GROUPS.flat().some(page => location.pathname.startsWith(servicePath(page.id)));
    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                className={classNames(styles.more_button, active && styles.more_button_active)}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label="More pages"
                data-testid="compact-more"
                onClick={() => setOpen(true)}
            >
                <svg width="16px" height="16px" aria-hidden="true">
                    <use xlinkHref={`${symbols}#kebab_horizontal`} />
                </svg>
            </button>
            {open && (
                <Sheet title="Pages" onClose={() => setOpen(false)} returnFocusRef={triggerRef} data-testid="compact-more-sheet">
                    <ActionList.List aria-label="Pages">
                        {SERVICE_GROUPS.map(group => group.map(page => (
                            <ActionList.ListItem
                                key={page.id}
                                selected={location.pathname.startsWith(servicePath(page.id))}
                                data-rail-page={page.id}
                                onClick={() => {
                                    setOpen(false);
                                    navigate(servicePath(page.id));
                                }}
                            >
                                <ActionList.Leading>
                                    <svg width="16px" height="16px" aria-hidden="true">
                                        <use xlinkHref={`${symbols}#${page.icon}`} />
                                    </svg>
                                </ActionList.Leading>
                                <ActionList.ItemText>
                                    <ActionList.ItemTextTitle>{page.label}</ActionList.ItemTextTitle>
                                    <ActionList.ItemTextDescription>{page.mock ? 'Mock data' : undefined}</ActionList.ItemTextDescription>
                                </ActionList.ItemText>
                            </ActionList.ListItem>
                        ))).flat()}
                    </ActionList.List>
                </Sheet>
            )}
        </>
    );
}

export function CompactChrome(props: Props): React.ReactElement {
    return (
        <div className={classNames(styles.chrome, props.className)} data-workbook-chrome>
            {props.onOpenDrawer != null && (
                <IconButton
                    className={styles.menu_button}
                    ref={props.drawerTriggerRef}
                    variant={ButtonVariant.Invisible}
                    aria-label={props.drawerLabel ?? 'Open menu'}
                    data-testid="open-workbench"
                    onClick={props.onOpenDrawer}
                >
                    <ThreeBarsIcon />
                </IconButton>
            )}
            <nav className={styles.rail_pages} aria-label="Areas">
                <NavRailPages wide={false} groups={1} />
                <MorePages />
            </nav>
            <NavBarActions workbookId={props.workbookId} className={`${DETACHED_NAV_BAR_ACTIONS} ${styles.system_actions}`} />
        </div>
    );
}
