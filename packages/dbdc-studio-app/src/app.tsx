// The entry of DBDC Studio. For now a page that proves the stack works: the DashQL core analyzes SQL, and the
// embedded Hyper of hyperdb-wasm runs a query. Both are wired the way @akohn/dashql-react documents for hosts.
import './app.css';

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import coreWasmUrl from '@akohn/dashql/wasm?url';
import { BufferLogger } from '@akohn/dashql/platform/logger/logger';
import { LoggerContext } from '@akohn/dashql-react/logger';
import { DashQLCoreProvider } from '@akohn/dashql-react/platform/core_provider';
import { EmbeddedDatabaseProvider } from '@akohn/dashql-react/platform/embedded_database_provider';

import { setupWebHyperDB } from './hyperdb.js';
import { ProofPage } from './proof.js';

const logger = new BufferLogger();

function App(): React.ReactElement {
    return (
        <LoggerContext.Provider value={logger}>
            <DashQLCoreProvider wasmUrl={coreWasmUrl}>
                <EmbeddedDatabaseProvider setupDatabase={setupWebHyperDB}>
                    <ProofPage />
                </EmbeddedDatabaseProvider>
            </DashQLCoreProvider>
        </LoggerContext.Provider>
    );
}

const element = document.getElementById('root');
if (element == null) throw new Error('missing #root');
createRoot(element).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);
