// The drawer of a compact window, opened by the menu button at the start of the dark chrome: the pages of the app at
// its top, below them what the page puts there, the workbench of a workbook. Generalized from
// workbook/navigation/workbook_navigation_drawer.tsx of DashQL, whose drawer holds the workbench only.
import * as React from 'react';
import * as styles from './app_drawer.module.css';
import symbols from '@akohn/dashql-svg-symbols';

import { XIcon } from '@akohn/dashql-react/components/symbol_icon';
import { Portal } from '@akohn/dashql-react/components/portal';
import { ButtonVariant, IconButton } from '@akohn/dashql-react/components/button';
import { useOverlay } from '@akohn/dashql-react/components/overlay';
import { useFocusTrap } from '@akohn/dashql-react/dom/focus';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { BrandLogo } from '../config/brand.js';
import { useRailEntries } from './nav_rail.js';

interface Props {
    onClose: () => void;
    returnFocusRef: React.RefObject<HTMLElement | null>;
    /// What the page shows below the pages, the workbench of a workbook
    children?: React.ReactNode;
}

/// The pages of the app as a list, the current one in the dark of the chrome
function DrawerPages(props: { onNavigate: () => void }): React.ReactElement {
    const groups = useRailEntries();
    return (
        <nav className={styles.pages} aria-label="Pages">
            {groups.map((group, i) => (
                <ul key={i} className={styles.page_group} aria-label={group.title ?? undefined}>
                    {group.bottom && group.title != null && <li className={styles.group_title} aria-hidden="true">{group.title}</li>}
                    {group.entries.map(entry => (
                        <li key={entry.key}>
                            <button
                                type="button"
                                className={classNames(styles.page, entry.active && styles.page_active)}
                                aria-current={entry.active ? 'page' : undefined}
                                data-rail-page={entry.servicePage ?? undefined}
                                onClick={() => {
                                    props.onNavigate();
                                    entry.open();
                                }}
                            >
                                <svg width="16px" height="16px" aria-hidden="true">
                                    <use xlinkHref={`${symbols}#${entry.icon}`} />
                                </svg>
                                <span className={styles.page_label}>{entry.label}</span>
                                {entry.mock && <span className={styles.page_mock}>Mock</span>}
                            </button>
                        </li>
                    ))}
                </ul>
            ))}
        </nav>
    );
}

export function AppDrawer(props: Props): React.ReactElement {
    const closeButtonRef = React.useRef<HTMLButtonElement>(null);
    const overlayRef = useOverlay({
        onEscape: props.onClose,
        onClickOutside: props.onClose,
        returnFocusRef: props.returnFocusRef,
        initialFocusRef: closeButtonRef,
    });
    useFocusTrap({
        containerRef: overlayRef as React.RefObject<HTMLElement>,
        initialFocusRef: closeButtonRef as React.RefObject<HTMLElement>,
    });
    return (
        <Portal>
            <div>
                <div className={styles.backdrop} aria-hidden="true" />
                <aside
                    ref={overlayRef}
                    className={classNames(styles.drawer, props.children != null && styles.drawer_with_body)}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Navigation"
                    data-testid="app-drawer"
                >
                    <header className={styles.header}>
                        {/* The brand like in the stripe at the top, in the colors of the text on the white header */}
                        <div className={styles.brand}>
                            <BrandLogo height={14} ariaHidden />
                        </div>
                        <IconButton ref={closeButtonRef} variant={ButtonVariant.Invisible} aria-label="Close navigation" onClick={props.onClose}>
                            <XIcon />
                        </IconButton>
                    </header>
                    <DrawerPages onNavigate={props.onClose} />
                    {props.children != null && <div className={styles.body}>{props.children}</div>}
                </aside>
            </div>
        </Portal>
    );
}
