// The pages of the rail, in groups. Workbooks and Shell are the pages of the workspace, the service pages show what
// the Database.com service would provide. They are mocks with fake data for now, see src/service.

/// A page of the service, a route of its own
export interface ServicePageInfo {
    /// The id of the page, its route is /<id>
    id: 'catalog' | 'ingestion' | 'byol' | 'history' | 'usage' | 'account-usage' | 'users' | 'account';
    /// The label in the rail
    label: string;
    /// The icon in the rail, a symbol of @akohn/dashql-react/symbols.svg
    icon: string;
    /// Is the page a mock with fake data?
    mock: boolean;
}

export type RailPage =
    | { type: 'workspace' }
    | { type: 'shell' }
    | { type: 'service'; page: ServicePageInfo };

export const SERVICE_PAGES: Record<ServicePageInfo['id'], ServicePageInfo> = {
    catalog: { id: 'catalog', label: 'Catalog', icon: 'database_24', mock: true },
    ingestion: { id: 'ingestion', label: 'Ingestion', icon: 'upload_24', mock: true },
    byol: { id: 'byol', label: 'BYOL', icon: 'plug_24', mock: true },
    history: { id: 'history', label: 'History', icon: 'versions_24', mock: true },
    usage: { id: 'usage', label: 'My usage', icon: 'stats_24', mock: true },
    'account-usage': { id: 'account-usage', label: 'Account usage', icon: 'dashboard_24', mock: true },
    users: { id: 'users', label: 'Users and roles', icon: 'person_24', mock: true },
    account: { id: 'account', label: 'Account', icon: 'shield_lock_24', mock: true },
};

const service = (id: ServicePageInfo['id']): RailPage => ({ type: 'service', page: SERVICE_PAGES[id] });

/// A group of the rail. The admin group sits at the bottom of the rail and has a title in the wide rail and the drawer.
export interface RailGroup {
    title: string | null;
    pages: RailPage[];
    /// At the bottom of the rail, above the button that widens it
    bottom?: boolean;
}

/// The groups of the rail, separated by a line: work, data, my activity, and the administration of the account
export const RAIL_PAGES: RailGroup[] = [
    { title: null, pages: [{ type: 'workspace' }, { type: 'shell' }] },
    { title: 'Data', pages: [service('catalog'), service('ingestion'), service('byol')] },
    { title: 'Activity', pages: [service('history'), service('usage')] },
    { title: 'Admin', pages: [service('account-usage'), service('users'), service('account')], bottom: true },
];

/// The path of a service page
export function servicePath(id: ServicePageInfo['id']): string {
    return `/${id}`;
}

/// The service page of a pathname, null on the pages of the workspace
export function servicePageOfPath(pathname: string): ServicePageInfo | null {
    const id = pathname.split('/')[1];
    return id != null && id in SERVICE_PAGES ? SERVICE_PAGES[id as ServicePageInfo['id']] : null;
}
