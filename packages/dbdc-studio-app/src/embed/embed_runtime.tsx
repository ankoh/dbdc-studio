import * as React from 'react';

import { createRuntime } from '@akohn/dashql/runtime';
import { FRAME_UPDATE_SCHEDULER } from '@akohn/dashql/runtime/store/update_scheduler';
import { WebHttpClient } from '@akohn/dashql/platform/web_http_client';
import { RuntimeContextProvider } from '@akohn/dashql-react/hooks';
import { usePageRuntime } from '@akohn/dashql-react/platform/page_runtime';

import { createChannelConnector, type ChannelClients } from '../connections/hyper/hyper_connection_setup.js';
import { useEmbeddedDatabaseSetup } from '../host/embedded_database_provider.js';
import { useDashQLCore } from '../host/core_provider.js';
import { useLogger } from '../host/logger_provider.js';

// The runtime of DashQL for the embed: the core and the embedded Hyper of the providers above it, the http client of
// the browser, and nothing that lasts. No storage, no workbooks, no OAuth and no catalog: the embed runs one query on a
// connection whose token the Slack app handed over, and analyzes its result in the embedded Hyper.

interface Props {
    /// What shows until the core is there
    loading: React.ReactNode;
    children: React.ReactNode;
}

export function EmbedRuntimeProvider(props: Props) {
    const core = useDashQLCore();
    if (core == null) return <>{props.loading}</>;
    return <EmbedRuntime core={core}>{props.children}</EmbedRuntime>;
}

function EmbedRuntime(props: { core: NonNullable<ReturnType<typeof useDashQLCore>>; children: React.ReactNode }) {
    const logger = useLogger();
    const setupDatabase = useEmbeddedDatabaseSetup();
    const setupRef = React.useRef(setupDatabase);
    setupRef.current = setupDatabase;

    const runtime = usePageRuntime(() => {
        const setupEmbeddedDatabase = async (context: string) => {
            const setup = setupRef.current;
            if (setup == null) throw new Error('The embed has no embedded database');
            return await setup(context);
        };
        // Hyper over HTTP only, the browser has no gRPC
        const clients = (): ChannelClients => ({ grpcClient: null, setupEmbeddedDatabase });
        return createRuntime({
            logger,
            core: props.core,
            scheduler: FRAME_UPDATE_SCHEDULER,
            http: new WebHttpClient(),
            channels: createChannelConnector(clients),
            computeDatabase: () => setupEmbeddedDatabase('compute'),
            catalogLoader: false,
        });
    });
    return <RuntimeContextProvider value={runtime}>{props.children}</RuntimeContextProvider>;
}
