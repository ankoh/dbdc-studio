// The embedded Hyper of the app: `setupWebHyperDB` of @akohn/dashql with the files of hyperdb-wasm that the app serves.
// The aliases @dbdc-studio/hyperdb-wasm* are defined in vite.config.tpl.ts.
import type { EmbeddedComputeDatabase } from '@akohn/dashql/platform/embedded_database';
import type { Logger } from '@akohn/dashql/platform/logger/logger';
import {
    setupWebHyperDB as setupWebHyperDBOf,
    type EmbeddedDatabaseOptions,
    type HyperDBWebAssets,
    type SetupProgress,
} from '@akohn/dashql/platform/hyperdb/hyperdb_web';

import engineUrl from '@dbdc-studio/hyperdb-wasm-js?url';
import workerUrl from '@dbdc-studio/hyperdb-wasm-worker?url';
import wasmUrl from '@dbdc-studio/hyperdb-wasm?url';
import workerBridgeUrl from './hyperdb_worker_bridge.js?url&no-inline';

/// The files of hyperdb-wasm that the app serves
export const HYPERDB_WEB_ASSETS: HyperDBWebAssets = {
    engine: new URL(engineUrl, import.meta.url),
    wasm: new URL(wasmUrl, import.meta.url),
    worker: new URL(workerUrl, import.meta.url),
    workerBridge: new URL(workerBridgeUrl, import.meta.url),
};

/// Set up the embedded Hyper of the app
export async function setupWebHyperDB(
    context: string,
    logger: Logger,
    onSetupProgress?: (progress: SetupProgress) => void,
    options: EmbeddedDatabaseOptions = {},
): Promise<EmbeddedComputeDatabase> {
    return await setupWebHyperDBOf(context, logger, HYPERDB_WEB_ASSETS, onSetupProgress, options);
}
