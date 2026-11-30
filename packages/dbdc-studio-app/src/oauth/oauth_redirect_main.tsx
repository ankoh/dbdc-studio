import * as React from 'react';

import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';

import { BrandProvider } from '../config/brand.js';
import { GitHubTheme } from '../styles/github_theme.js';
import { LoggerProvider } from '../host/logger_provider.js';
import { RedirectPage } from './oauth_redirect.js';

import '@akohn/dashql-react/style.css';
import '@akohn/dashql-react/fonts/fonts.css';
import '@akohn/dashql-react/styles/colors.css';
import '@akohn/dashql-react/styles/tokens.css';
import '../styles/globals.css';
import '@akohn/dashql-react/styles/flavors/dbcom.css';
import '../styles/dbdc.css';

const element = document.getElementById('root');
const root = createRoot(element!);
root.render(
    <React.StrictMode>
        <BrowserRouter>
            <BrandProvider>
                <GitHubTheme>
                    <LoggerProvider>
                        <Routes>
                            <Route path="*" element={<RedirectPage />} />
                        </Routes>
                    </LoggerProvider>
                </GitHubTheme>
            </BrandProvider>
        </BrowserRouter>
    </React.StrictMode>,
);
