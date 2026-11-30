// The relaunch of the app, trimmed from host/process.ts of DashQL: DBDC Studio has no storage handoff between hosts.
import type * as core from '@akohn/dashql';
import { Logger } from '@akohn/dashql/platform/logger/logger';

import { type AppRestart } from './app_hand_over.js';
import { reloadPage } from './reload_page.js';

const LOG_CTX = 'relaunch';

/// What a relaunch needs
export interface RelaunchContext {
    logger: Logger;
    setupCore: (context: string) => Promise<core.DashQL>;
    restart: AppRestart;
    onHandoffProgress?: (copied: number, total: number) => void;
}

/// Relaunch the app, a native host installs a downloaded update on the way
export async function relaunch({ logger }: RelaunchContext): Promise<void> {
    logger.info("Relaunching", {}, LOG_CTX);
    const host = globalThis.dashqlHost;
    if (host?.updates === undefined) {
        reloadPage();
        return;
    }
    await host.updates.install();
}
