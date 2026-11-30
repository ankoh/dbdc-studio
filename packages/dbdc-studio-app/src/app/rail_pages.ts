// The pages of the rail, in groups. Workbooks and Shell are the pages of the workspace, the service pages show what
// the Database.com service would provide. They are mocks with fake data for now, see src/service.

/// A page of the service, a route of its own
export interface ServicePageInfo {
    /// The id of the page, its route is /<id>
    id: 'catalog' | 'ingestion' | 'history' | 'compute' | 'usage' | 'admin';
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
    history: { id: 'history', label: 'History', icon: 'versions_24', mock: true },
    compute: { id: 'compute', label: 'Compute', icon: 'zap_24', mock: true },
    usage: { id: 'usage', label: 'Usage', icon: 'stats_24', mock: true },
    admin: { id: 'admin', label: 'Admin', icon: 'shield_lock_24', mock: true },
};

const service = (id: ServicePageInfo['id']): RailPage => ({ type: 'service', page: SERVICE_PAGES[id] });

/// The groups of the rail, separated by a line: work, data, operations, the account
export const RAIL_PAGES: RailPage[][] = [
    [{ type: 'workspace' }, { type: 'shell' }],
    [service('catalog'), service('ingestion')],
    [service('history'), service('compute'), service('usage')],
    [service('admin')],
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
