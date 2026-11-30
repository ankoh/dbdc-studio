// The bridge of a native host as the code copied from DashQL (packages/dashql-app/types/host.d.ts) reads it. The
// native host of DBDC Studio installs none yet, the app takes the paths of the web app.
interface DashQLStartupResult {
    embeddedDatabase: 'hyperdb-wasm' | null;
    error?: string;
    host: 'electron' | 'tauri' | 'web';
    status: 'failed' | 'ready';
}

/// The bridge that the host of the app (the Electron preload script, the Tauri host) installs as `globalThis.dashqlHost`.
/// A host leaves out the optional members it lacks (the Tauri host names its own, `BRIDGE_MEMBERS` of
/// packages/dashql-tauri/src/lib.rs), the page hides the feature or takes the path of the web app.
interface DashQLHostBridge {
    /// Claim the access to a workbook folder that the storage registered before the app granted folders.
    /// Accepted once, on the first start with folder grants, for a folder that holds a workbook file.
    claimWorkbookFolder(path: string): Promise<boolean>;
    /// The file system, see packages/dashql/src/platform/native_fs.ts
    fs: import('@akohn/dashql/platform/file_system').FileSystem;
    getInitialDeepLinks(): Promise<Array<{type: "event" | "workbook" | "zip"; value: string}>>;
    /// The handoff folder of the Electron host, the page writes its storage into it before it installs the Tauri app
    /// (docs/wip/tauri_migration.md, phase 3)
    handoffExport?: import('@akohn/dashql/platform/storage/storage_handoff').HandoffWriter;
    /// The handoff folder as the Tauri host reads it, the page imports it at the first start
    handoffImport?: import('@akohn/dashql/platform/storage/storage_handoff').HandoffReader;
    /// The host that provides the bridge
    kind: 'electron' | 'tauri';
    /// Send a request through the native proxy, the page speaks gRPC through it
    nativeProxyRequest(request: unknown): Promise<unknown>;
    onDeepLink(listener: (link: {type: "event" | "workbook" | "zip"; value: string}) => void): () => void;
    /// Write the pending changes before a window closes, the host waits until the handler resolves
    onFlush(handler: () => Promise<void>): () => void;
    openExternal(url: string): Promise<void>;
    /// Receive the redirect of an OAuth flow on a loopback address
    oauthLoopback?: {
        listen(callbackUrl: string): Promise<number>;
        wait(loopbackId: number): Promise<DashQLOAuthLoopbackResult>;
        close(loopbackId: number): Promise<void>;
    };
    openDirectory?(title: string): Promise<string | null>;
    /// Load the page again in a new web view instead of `location.reload()`, see host/reload_page.ts
    reload?(): Promise<void>;
    /// Follow the color scheme of the app in the native window: its background while loading and its controls
    setColorScheme(scheme: 'light' | 'dark' | 'system'): Promise<void>;
    updates?: {
        /// Check the channel of the installed app
        check(): Promise<DashQLHostUpdateStatus>;
        download(channel: DashQLUpdateChannel): Promise<void>;
        getStatus(): Promise<DashQLHostUpdateStatus>;
        install(): Promise<void>;
        onStatus(listener: (status: DashQLHostUpdateStatus) => void): () => void;
    };
}

interface DashQLOAuthLoopbackResult {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
}

/// dev is DashQL Dev, which updates from its channel only
type DashQLUpdateChannel = 'latest' | 'stable' | 'dev';

/// The status of the updates. `handoff` is an update of the Electron app to the Tauri app, which needs the handoff of
/// the storage before it installs.
type DashQLHostUpdateStatus =
    | {status: 'disabled'}
    | {status: 'checking'; channel: DashQLUpdateChannel}
    | {status: 'up-to-date'; channel: DashQLUpdateChannel; version: string}
    | {status: 'available'; channel: DashQLUpdateChannel; version: string; handoff?: boolean}
    | {status: 'downloading'; channel: DashQLUpdateChannel; version: string; transferred: number; total: number; handoff?: boolean}
    | {status: 'downloaded'; channel: DashQLUpdateChannel; version: string; handoff?: boolean}
    | {status: 'error'; channel: DashQLUpdateChannel; message: string};

declare var __DBDC_STUDIO_STARTUP__: DashQLStartupResult | undefined;
declare var dashqlHost: DashQLHostBridge | undefined;
