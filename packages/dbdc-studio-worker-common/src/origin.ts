// The hosts that a Worker sends logins and tokens to: the orgs and their Data Cloud tenants, on the suffixes of
// ORG_HOST_SUFFIXES.

/// Is a host one of the allowed hosts: equal to one of the suffixes or below it
export function isAllowedHost(host: string, suffixes: string[]): boolean {
    const lower = host.toLowerCase();
    return suffixes.some(suffix => {
        const s = suffix.trim().toLowerCase().replace(/^\./, '');
        return s.length > 0 && (lower === s || lower.endsWith(`.${s}`));
    });
}

export function parseHostSuffixes(list: string): string[] {
    return list
        .split(',')
        .map(s => s.trim())
        .filter(s => s.length > 0);
}

/// An https origin on an allowed host, null otherwise
export function readOrigin(value: string | null, hostSuffixes: string[]): string | null {
    if (value === null) return null;
    let url: URL;
    try {
        url = new URL(value.includes('://') ? value : `https://${value}`);
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') return null;
    if (!isAllowedHost(url.hostname, hostSuffixes)) return null;
    return url.origin;
}
