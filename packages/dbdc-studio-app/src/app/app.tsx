// The entry of DBDC Studio, the client of Database.com. The structure is the one of DashQL (app/app.tsx there) in its
// Database.com flavor, reduced to the workbooks with their console and shell, and the pages of the service.
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Routes, Navigate, BrowserRouter, HashRouter, useLocation } from 'react-router-dom';

import { AppConfigProvider, useAppConfig } from '../config/app_config.js';
import { AppLoader } from './loading/app_loader.js';
import { AppLoadingPage } from './app_loading_page.js';
import { IndicatorStatus } from '@akohn/dashql-react/components/status_indicator';
import { AppOwnershipGate } from './app_ownership_gate.js';
import { AppSettingsSync, useAppSettingsReady } from '../config/app_settings_sync.js';
import { BrandProvider } from '../config/brand.js';
import { DashQLCoreProvider } from '../host/core_provider.js';
import { RuntimeProvider } from '../host/runtime_provider.js';
import { GitHubTheme } from '../styles/github_theme.js';
import { HttpClientProvider } from '../host/http/http_client_provider.js';
import { LoggerToast } from '../diagnostics/logger_toast.js';
import { NavBarContainer } from './navbar.js';
import { PlatformEventListenerProvider } from '../host/events/event_listener_provider.js';
import { RouterReset } from './router_reset.js';
import { StorageProvider } from '../storage/storage_provider.js';
import { VersionCheck } from '../host/version/version_check.js';
import { WorkbookCommands } from '../workbook/scripts/workbook_commands.js';
import { WorkbookViewModeProvider } from '../workbook/workbook_view_mode.js';
import { WorkbookPage } from '../workbook/workbook_page.js';
import { WorkbookResultsProvider } from '../storage/workbook_results_provider.js';
import { getGlobalLogger, LoggerProvider } from '../host/logger_provider.js';
import { stringifyError } from '@akohn/dashql/platform/logger/logger';
import { EmbeddedDatabaseProvider, type EmbeddedDatabaseOptions } from '../host/embedded_database_provider.js';
import { insetContentForKeyboard, resizeContentForKeyboard } from './viewport_keyboard.js';
import { SERVICE_ROUTES } from '../service/service_routes.js';
import * as backdropStyles from './backdrop.module.css';

import '@akohn/dashql-react/style.css';
import '@akohn/dashql-react/fonts/fonts.css';
import '@akohn/dashql-react/styles/colors.css';
import '@akohn/dashql-react/styles/tokens.css';
import '../styles/globals.css';
import '@akohn/dashql-react/styles/flavors/dbcom.css';
import '../styles/dbdc.css';

const LOG_CTX = 'app';

// The RuntimeProvider creates the runtime of DashQL once the core is there, over the storage, the http client, the
// clients of the channels, the embedded database and the mock of Salesforce of the providers above it. The loading page
// shows until then.
const WorkbookProviders = (props: { children: React.ReactElement }) => (
    <RuntimeProvider loading={<AppLoadingPage pauseAfterSetup={false} progress={null} embeddedDatabaseStatus={IndicatorStatus.None} />}>
        <WorkbookViewModeProvider>
            <WorkbookCommands>
                <AppLoader>
                    {props.children}
                </AppLoader>
            </WorkbookCommands>
        </WorkbookViewModeProvider>
    </RuntimeProvider>
);

/// The embedded database with the startup options of the app settings.
/// It waits until the persisted settings are loaded, a change of the options applies with a restart of the app.
const AppEmbeddedDatabaseProvider = (props: { children: React.ReactElement }) => {
    const config = useAppConfig();
    const settingsReady = useAppSettingsReady();
    const experimentalWasmBackend = config?.settings?.experimental_wasm_backend === true;
    const options = React.useMemo<EmbeddedDatabaseOptions | null>(
        () => (settingsReady ? { experimentalWasmBackend } : null),
        [settingsReady, experimentalWasmBackend],
    );
    return <EmbeddedDatabaseProvider options={options}>{props.children}</EmbeddedDatabaseProvider>;
};

const AppProviders = (props: { children: React.ReactElement }) => (
    <GitHubTheme>
        <LoggerProvider>
            <LoggerToast />
            <AppConfigProvider>
                <PlatformEventListenerProvider>
                    <VersionCheck>
                        <AppOwnershipGate>
                            <DashQLCoreProvider>
                                <StorageProvider>
                                    <HttpClientProvider>
                                        <AppSettingsSync>
                                            <AppEmbeddedDatabaseProvider>
                                                <WorkbookResultsProvider>
                                                    <WorkbookProviders>
                                                        {props.children}
                                                    </WorkbookProviders>
                                                </WorkbookResultsProvider>
                                            </AppEmbeddedDatabaseProvider>
                                        </AppSettingsSync>
                                    </HttpClientProvider>
                                </StorageProvider>
                            </DashQLCoreProvider>
                        </AppOwnershipGate>
                    </VersionCheck>
                </PlatformEventListenerProvider>
            </AppConfigProvider>
        </LoggerProvider>
    </GitHubTheme>
);

// The native host serves files only, no page for every path: the routes live in the hash there
const Router = __DBDC_STUDIO_NATIVE__ ? HashRouter : BrowserRouter;

const NavigateWithState = (props: { to: string }): React.ReactElement => {
    const location = useLocation();
    return <Navigate to={props.to} replace state={location.state} />;
};

function logRecoverableReactError(error: unknown, errorInfo: React.ErrorInfo) {
    // We're not part of the provider tree, the logger is global
    const logger = getGlobalLogger();
    if (logger == null) {
        return;
    }
    logger.info("React encountered a recoverable error", {
        error: stringifyError(error),
        stack: errorInfo.componentStack,
    }, LOG_CTX);
}

// The keyboard of a touch screen resizes the content, the page measures the keyboard where the engine doesn't
if (!resizeContentForKeyboard(document, navigator)) insetContentForKeyboard(window);

/// The dark backdrop behind the rail, the stripe and the card of the page
const Backdrop = (props: { children: React.ReactElement }) => (
    <div className={backdropStyles.backdrop}>{props.children}</div>
);

const element = document.getElementById('root');
const root = createRoot(element!, {
    onRecoverableError: logRecoverableReactError
});
root.render(
    <React.StrictMode>
        <BrandProvider>
            <Router>
                <RouterReset />
                <AppProviders>
                    <Backdrop>
                        <NavBarContainer>
                            <Routes>
                                <Route index Component={WorkbookPage} />
                                <Route path="/workbooks/:workbookId" Component={WorkbookPage} />
                                {SERVICE_ROUTES.map(route => (
                                    <Route key={route.path} path={route.path} element={route.element} />
                                ))}
                                <Route path="*" element={<NavigateWithState to="/" />} />
                            </Routes>
                        </NavBarContainer>
                    </Backdrop>
                </AppProviders>
            </Router>
        </BrandProvider>
    </React.StrictMode>
);
