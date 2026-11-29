// The browser test of the app: serves a bundle like Cloudflare Pages does, opens it in Chromium, Firefox or WebKit and
// waits until both checks of the proof page report "ok", see src/proof.tsx. With DBDC_STUDIO_BROWSER_COVERAGE=1 it
// writes the line coverage of the app sources (Chromium only) to the undeclared outputs of the test.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const playwright = await import('playwright-core');
const { mapCoverage, toLcov, toSummary } = await import('./browser_coverage.mjs');
const { serveBundle } = await import('./static_server.mjs');

const root = resolve(process.argv[2]);
const timeout = Number.parseInt(process.env.DBDC_STUDIO_BROWSER_TEST_TIMEOUT ?? '120000', 10);
const browserName = process.env.DBDC_STUDIO_BROWSER ?? 'chromium';
const browserType = playwright[browserName];
if (!browserType) throw new Error(`Unsupported browser: ${browserName}`);
const executablePath = process.env.DBDC_STUDIO_BROWSER_EXECUTABLE;
if (!executablePath) throw new Error('DBDC_STUDIO_BROWSER_EXECUTABLE is not set');
const outputs = process.env.TEST_UNDECLARED_OUTPUTS_DIR;
const collectCoverage = process.env.DBDC_STUDIO_BROWSER_COVERAGE === '1';
if (collectCoverage && browserName !== 'chromium') throw new Error('Coverage needs the V8 profiler of Chromium');

const CHECKS = ['core-check', 'hyperdb-check'];

const server = await serveBundle(root);
const launchOptions = {
    // Firefox resolves XPCOM resources relative to the physical app bundle, not a runfiles symlink.
    executablePath: realpathSync(executablePath),
    headless: true,
};
// The ephemeral contexts of WebKit have no OPFS, navigator.storage.getDirectory() fails and Hyper never starts. WebKit
// gets a persistent context with a profile of its own instead.
const browser = browserName === 'webkit' ? null : await browserType.launch(launchOptions);
const context = browser == null
    ? await browserType.launchPersistentContext(mkdtempSync(join(process.env.TEST_TMPDIR ?? tmpdir(), 'profile-')), launchOptions)
    : await browser.newContext();

try {
    const page = await context.newPage();
    const browserErrors = [];
    page.on('console', message => {
        if (message.type() === 'error') browserErrors.push(message.text());
    });
    page.on('pageerror', error => browserErrors.push(`${error.name}: ${error.message}`));
    const profiler = collectCoverage ? await context.newCDPSession(page) : null;
    if (profiler) {
        await profiler.send('Profiler.enable');
        await profiler.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    }

    const startedAt = performance.now();
    // Not the load event: the page keeps loading the engine of Hyper in the background, which can hold it back
    await page.goto(`${server.url}/`, { waitUntil: 'domcontentloaded' });
    const isolated = await page.evaluate(() => globalThis.crossOriginIsolated);
    if (!isolated) throw new Error('The page is not cross-origin isolated, check _headers');

    const statuses = async () => Object.fromEntries(await Promise.all(CHECKS.map(async id =>
        [id, await page.getAttribute(`[data-testid="${id}"]`, 'data-status')])));
    try {
        await page.waitForFunction(
            ids => ids.every(id => document.querySelector(`[data-testid="${id}"]`)?.getAttribute('data-status') !== 'pending'),
            CHECKS,
            { polling: 250, timeout },
        );
    } catch (error) {
        console.error(`Timed out after ${timeout} ms: ${JSON.stringify(await statuses())}`);
        if (browserErrors.length > 0) console.error(`\nBrowser errors:\n${browserErrors.join('\n')}`);
        throw error;
    }
    const result = await statuses();
    const failed = CHECKS.filter(id => result[id] !== 'ok');
    for (const id of failed) {
        console.error(`${id} failed:\n${await page.textContent(`[data-testid="${id}"]`)}`);
    }
    if (failed.length === 0) {
        const tables = await page.$$eval('[data-testid="core-tables"] code', nodes => nodes.map(node => node.textContent));
        const answer = await page.textContent('[data-testid="hyperdb-answer"]');
        console.log(`core: ${tables.join(', ')}`);
        console.log(`hyperdb: answer=${answer}`);
        if (!tables.includes('sales.orders') || !tables.includes('crm.customers')) {
            console.error(`The core found other tables than sales.orders and crm.customers: ${tables.join(', ')}`);
            failed.push('core-tables');
        }
        if (answer !== '42') {
            console.error(`Hyper answered ${answer}, not 42`);
            failed.push('hyperdb-answer');
        }
    }
    console.log(`${browserName}: ${CHECKS.length - failed.length}/${CHECKS.length} checks ok in ${((performance.now() - startedAt) / 1000).toFixed(2)}s`);

    if (profiler) {
        const { result: scriptCoverages } = await profiler.send('Profiler.takePreciseCoverage');
        await profiler.send('Profiler.stopPreciseCoverage');
        const coverage = mapCoverage(root, scriptCoverages);
        const coverageSummary = toSummary(coverage);
        console.log(coverageSummary.split('\n', 1)[0]);
        if (outputs) {
            writeFileSync(join(outputs, 'coverage.dat'), toLcov(coverage.lines, 'packages/dbdc-studio-app/'));
            writeFileSync(join(outputs, 'coverage_summary.txt'), `${coverageSummary}\n`);
        }
    }
    if (browserErrors.length > 0) console.error(`\nBrowser errors:\n${browserErrors.join('\n')}`);
    if (failed.length > 0) process.exitCode = 1;
} finally {
    await context.close();
    await browser?.close();
    await server.close();
}
