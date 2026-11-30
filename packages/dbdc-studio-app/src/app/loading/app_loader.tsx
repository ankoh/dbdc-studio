import * as React from 'react';

import { useLocation } from 'react-router-dom';
import { useRouteContext, useSelectOpeningWorkbook } from '../router.js';
import { AppLoadingPage } from '../app_loading_page.js';
import { canShowApp } from './app_loading_logic.js';
import { useAppConfig, useAppConfigError } from '../../config/app_config.js';
import { useOptionalRuntime, useWorkbook } from '@akohn/dashql-react/hooks';
import { AppSetupConfirmationProvider, useAppSetup } from './app_setup.js';
import { StartupStatus } from '../startup_status.js';

export const AppLoader: React.FC<React.PropsWithChildren> = (props: React.PropsWithChildren) => {
    const config = useAppConfig();
    const configError = useAppConfigError();
    const routeContext = useRouteContext();
    const runtime = useOptionalRuntime();
    // The runtime sets up the connections of the opened workbook that need nothing of the user, the embedded Hyper. It
    // considers every connection once (`open_setup` of the runtime crate), once the config is loaded.
    const configLoaded = config != null;
    const openedWorkbook = useWorkbook(routeContext.workbookId ?? null);
    const openedWorkbookId = openedWorkbook?.workbookId ?? null;
    const openedConnections = openedWorkbook?.connectionIds.join(' ') ?? null;
    React.useEffect(() => {
        if (runtime == null || !configLoaded || openedWorkbookId == null) return;
        runtime.setUpOpenedWorkbook(openedWorkbookId);
    }, [runtime, configLoaded, openedWorkbookId, openedConnections]);

    // The import of a workbook that the app was started with, the setup then doesn't open another one
    const initialImport = React.useRef<Promise<boolean> | null>(null);
    const setup = useAppSetup(initialImport);
    const opened = setup.phase === 'opened';
    const pathname = useLocation().pathname;
    // Did the user confirm the finished setup? An app that pauses after its setup waits for it.
    const [confirmed, setConfirmed] = React.useState(false);
    const confirmFinishedSetup = React.useCallback(() => setConfirmed(true), []);

    useSelectOpeningWorkbook();

    // Setup done and workbook selected? Show main interface
    const pauseAfterSetup = config?.settings?.pauseAfterAppSetup ?? false;
    if (canShowApp({ phase: setup.phase, confirmed, pauseAfterSetup }, routeContext.workbookId, pathname)) {
        return (
            <AppSetupConfirmationProvider value={setConfirmed}>
                <StartupStatus phase={setup.phase} embeddedDatabaseStatus={setup.embeddedDatabaseStatus} />
                {props.children}
            </AppSetupConfirmationProvider>
        );
    } else {
        // Otherwise show the app loading page
        return <>
            <StartupStatus phase={setup.phase} embeddedDatabaseStatus={setup.embeddedDatabaseStatus} />
            <AppLoadingPage
                pauseAfterSetup={pauseAfterSetup}
                progress={setup.progress}
                embeddedDatabaseStatus={setup.embeddedDatabaseStatus}
                error={configError ?? setup.error}
                onContinue={opened ? confirmFinishedSetup : undefined}
            />
        </>;
    }
};
