// The browser test of the app: serves a bundle like Cloudflare Pages does, opens it in Chromium, Firefox or WebKit and
// runs the tests of the pages, see browser_page_tests.mjs. With DBDC_STUDIO_BROWSER_COVERAGE=1 it writes the line
// coverage of the app sources (Chromium only) to the undeclared outputs of the test.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const playwright = await import('playwright-core');
const { mapCoverage, toLcov, toSummary } = await import('./browser_coverage.mjs');
const { runPageTests } = await import('./browser_page_tests.mjs');
const { serveBundle } = await import('./static_server.mjs');

const root = resolve(process.argv[2]);
const browserName = process.env.DBDC_STUDIO_BROWSER ?? 'chromium';
const browserType = playwright[browserName];
if (!browserType) throw new Error(`Unsupported browser: ${browserName}`);
const executablePath = process.env.DBDC_STUDIO_BROWSER_EXECUTABLE;
if (!executablePath) throw new Error('DBDC_STUDIO_BROWSER_EXECUTABLE is not set');
const outputs = process.env.TEST_UNDECLARED_OUTPUTS_DIR;
const collectCoverage = process.env.DBDC_STUDIO_BROWSER_COVERAGE === '1';
if (collectCoverage && browserName !== 'chromium') throw new Error('Coverage needs the V8 profiler of Chromium');
// Only the tests whose names match, e.g. DBDC_STUDIO_PAGE_TESTS=console,shell
const only = process.env.DBDC_STUDIO_PAGE_TESTS?.split(',').filter(Boolean) ?? null;

const server = await serveBundle(root);
const launchOptions = {
    // Firefox resolves XPCOM resources relative to the physical app bundle, not a runfiles symlink.
    executablePath: realpathSync(executablePath),
    headless: true,
};
// The ephemeral contexts of WebKit have no OPFS, navigator.storage.getDirectory() fails and Hyper never starts. WebKit
// gets a persistent context with a profile of its own for every test instead.
const persistentContexts = browserName === 'webkit';
const browser = persistentContexts ? null : await browserType.launch(launchOptions);

async function newContext(options = {}) {
    return persistentContexts
        ? await browserType.launchPersistentContext(mkdtempSync(join(process.env.TEST_TMPDIR ?? tmpdir(), 'profile-')), { ...launchOptions, ...options })
        : await browser.newContext(options);
}

try {
    const startedAt = performance.now();
    const result = await runPageTests(newContext, server.url, { collectCoverage, outputs, only });
    for (const [name, seconds] of Object.entries(result.durations)) {
        console.log(`${result.failed.has(name) ? 'FAILED' : 'ok    '} ${name} in ${seconds.toFixed(2)}s`);
    }
    console.log(`${browserName}: ${result.passed}/${result.total} page tests passed in ${((performance.now() - startedAt) / 1000).toFixed(2)}s`);
    if (collectCoverage) {
        const coverage = mapCoverage(root, result.scriptCoverages);
        const coverageSummary = toSummary(coverage);
        console.log(coverageSummary.split('\n', 1)[0]);
        if (outputs) {
            writeFileSync(join(outputs, 'coverage.dat'), toLcov(coverage.lines, 'packages/dbdc-studio-app/'));
            writeFileSync(join(outputs, 'coverage_summary.txt'), `${coverageSummary}\n`);
        }
    }
    if (result.failures.length > 0) {
        console.error(`\n${result.failures.join('\n\n')}`);
        process.exitCode = 1;
    }
} finally {
    await browser?.close();
    await server.close();
}
