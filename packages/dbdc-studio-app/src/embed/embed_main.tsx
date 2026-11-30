// The embed of a query link, the side panel of a Slack Work Object, see docs/design/slack.md. The query runs in the
// runtime of DashQL like in the app: on a Hyper-over-HTTP connection with the Data Cloud token of the viewer, with its
// result analyzed in the embedded Hyper for the plots of the columns.

import * as React from 'react';
import { createRoot } from 'react-dom/client';

import { BrandProvider } from '../config/brand.js';
import { GitHubTheme } from '../styles/github_theme.js';
import { LoggerProvider } from '../host/logger_provider.js';
import { DashQLCoreProvider } from '../host/core_provider.js';
import { EmbeddedDatabaseProvider, type EmbeddedDatabaseOptions } from '../host/embedded_database_provider.js';
import { EmbedPage } from './embed_page.js';
import { takeEmbedInput } from './embed_link.js';

import '@akohn/dashql-react/style.css';
import '@akohn/dashql-react/fonts/fonts.css';
import '@akohn/dashql-react/styles/colors.css';
import '@akohn/dashql-react/styles/tokens.css';
import '../styles/globals.css';
import '@akohn/dashql-react/styles/flavors/dbcom.css';
import '../styles/dbdc.css';

/// The embedded Hyper starts with the defaults, the embed has no settings
const DATABASE_OPTIONS: EmbeddedDatabaseOptions = {};

// Before anything renders: the token leaves the URL
const input = takeEmbedInput(window.location, window.history);

const root = createRoot(document.getElementById('root')!);
root.render(
    <React.StrictMode>
        <BrandProvider>
            <GitHubTheme>
                <LoggerProvider>
                    <DashQLCoreProvider>
                        <EmbeddedDatabaseProvider options={DATABASE_OPTIONS}>
                            <EmbedPage input={input} />
                        </EmbeddedDatabaseProvider>
                    </DashQLCoreProvider>
                </LoggerProvider>
            </GitHubTheme>
        </BrandProvider>
    </React.StrictMode>,
);
