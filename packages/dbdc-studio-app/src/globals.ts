// The constants of the build, from the defines of vite.config.tpl.ts
export const DASHQL_BUILD_MODE: string = import.meta.env.DEV ? 'development' : 'production';
export const DASHQL_VERSION: string = __DBDC_STUDIO_VERSION__;
export const DASHQL_GIT_COMMIT: string = __DBDC_STUDIO_GIT_COMMIT__;
export const HYPERDB_WASM_VERSION: string = __HYPERDB_WASM_VERSION__;

/// The URL of the stable release manifest, published by tools/pack
export const DASHQL_STABLE_RELEASE_MANIFEST = new URL("https://get.dbdc.studio/stable.json");
/// The URL of the latest release manifest
export const DASHQL_LATEST_RELEASE_MANIFEST = new URL("https://get.dbdc.studio/latest.json");
/// The URL of the release manifest of DBDC Studio Dev, the channel dev
export const DASHQL_DEV_RELEASE_MANIFEST = new URL("https://get.dbdc.studio/dev.json");

export function isDebugBuild() {
    return import.meta.env.DEV;
}

/// The filename extension for archive files
export const DASHQL_ARCHIVE_FILENAME_EXT = "dashql";
