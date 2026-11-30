// The routes of the service pages, see app/rail_pages.ts for their place in the rail
import * as React from 'react';

import { SERVICE_PAGES, servicePath, type ServicePageInfo } from '../app/rail_pages.js';

const CatalogPage = React.lazy(() => import('./catalog/catalog_page.js'));
const IngestionPage = React.lazy(() => import('./ingestion/ingestion_page.js'));
const HistoryPage = React.lazy(() => import('./history/history_page.js'));
const UsagePage = React.lazy(() => import('./usage/usage_page.js'));
const ByolPage = React.lazy(() => import('./byol/byol_page.js'));
const AccountUsagePage = React.lazy(() => import('./admin/account_usage_page.js'));
const UsersPage = React.lazy(() => import('./admin/users_page.js'));
const AccountPage = React.lazy(() => import('./admin/account_page.js'));

const PAGES: Record<ServicePageInfo['id'], React.ComponentType> = {
    catalog: CatalogPage,
    ingestion: IngestionPage,
    history: HistoryPage,
    byol: ByolPage,
    usage: UsagePage,
    'account-usage': AccountUsagePage,
    users: UsersPage,
    account: AccountPage,
};

export interface ServiceRoute {
    path: string;
    element: React.ReactElement;
}

/// A route of a service page and the routes below it, e.g. /ingestion/:id
export const SERVICE_ROUTES: ServiceRoute[] = Object.values(SERVICE_PAGES).map(page => {
    const Page = PAGES[page.id];
    return {
        path: `${servicePath(page.id)}/*`,
        element: (
            <React.Suspense fallback={null}>
                <Page />
            </React.Suspense>
        ),
    };
});
