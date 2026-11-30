// The dark chrome at the top of a compact window, in place of the stripe and the rail (narrow_layouts.md of DashQL):
// the menu button at its start opens the drawer with every page of the app and what the page adds below them (the
// workbench of a workbook), the pages of the workspace follow, the overlays of the stripe sit at its end.
import * as React from 'react';
import * as styles from './compact_chrome.module.css';

import { IconButton, ButtonVariant } from '@akohn/dashql-react/components/button';
import { ThreeBarsIcon } from '@akohn/dashql-react/components/symbol_icon';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { AppDrawer } from './app_drawer.js';
import { DETACHED_NAV_BAR_ACTIONS, NavBarActions } from './navbar.js';
import { NavRailPages } from './nav_rail.js';

interface Props {
    /// The workbook of the page, the Client overlay shows its queries
    workbookId: string | null;
    /// What the drawer shows below the pages, called with a function that closes the drawer
    drawer?: (close: () => void) => React.ReactNode;
    className?: string;
}

export function CompactChrome(props: Props): React.ReactElement {
    const [drawerOpen, setDrawerOpen] = React.useState(false);
    const close = React.useCallback(() => setDrawerOpen(false), []);
    const triggerRef = React.useRef<HTMLButtonElement>(null);
    return (
        <div className={classNames(styles.chrome, props.className)} data-workbook-chrome>
            <IconButton
                className={styles.menu_button}
                ref={triggerRef}
                variant={ButtonVariant.Invisible}
                aria-label="Open navigation"
                aria-haspopup="dialog"
                aria-expanded={drawerOpen}
                data-testid="open-drawer"
                onClick={() => setDrawerOpen(true)}
            >
                <ThreeBarsIcon />
            </IconButton>
            <nav className={styles.rail_pages} aria-label="Areas">
                <NavRailPages wide={false} groups={1} />
            </nav>
            <NavBarActions workbookId={props.workbookId} className={`${DETACHED_NAV_BAR_ACTIONS} ${styles.system_actions}`} />
            {drawerOpen && (
                <AppDrawer onClose={close} returnFocusRef={triggerRef}>
                    {props.drawer?.(close)}
                </AppDrawer>
            )}
        </div>
    );
}
