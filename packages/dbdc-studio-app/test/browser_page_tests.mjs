// Tests of the real pages of the bundle, index.html and oauth.html, adapted from the page tests of DashQL
// (packages/dashql-app/test/browser_page_tests.mjs). Every test has a browser context of its own: the tests would see
// the storage and the app ownership lock of each other otherwise.
//
// A test fails if the page logs a console error, throws, or does not reach the state that the test waits for.
// The pages run without WebGL, they have to work on machines without it.

import { join } from 'node:path';

/// A page has to boot the core and Hyper
const PAGE_TIMEOUT = 60_000;

/// The checks of the startup that the native smoke tests read too (src/app/startup_status.tsx)
const STARTUP_CHECKS = ['core-check', 'hyperdb-check'];

/// The service pages of the rail, mocks with fake data (src/app/rail_pages.ts)
const SERVICE_PAGES = [
    { id: 'catalog', heading: 'Catalog' },
    { id: 'ingestion', heading: 'Ingestion' },
    { id: 'history', heading: 'Query History' },
    { id: 'compute', heading: 'Compute' },
    { id: 'usage', heading: 'Usage' },
    { id: 'admin', heading: 'Admin' },
];

/// Wait until the checks of the startup leave pending, fail unless both are ok
async function waitForStartup(page) {
    await page.waitForFunction(
        ids => ids.every(id => {
            const status = document.querySelector(`[data-testid="${id}"]`)?.getAttribute('data-status');
            return status != null && status !== 'pending';
        }),
        STARTUP_CHECKS,
        { polling: 100 },
    );
    for (const id of STARTUP_CHECKS) {
        const status = await page.getAttribute(`[data-testid="${id}"]`, 'data-status');
        if (status !== 'ok') throw new Error(`${id} is ${status}`);
    }
}

/// Wait until the storage wrote a script with the text to OPFS and keeps it. The writer debounces the edits, and a reload
/// doesn't wait for the write that the page starts when it goes away. Only the `.sql` files count: Chromium writes into
/// a swap file `<name>.crswap` and moves it over the script when the write closes. Firefox truncates the file and writes
/// it again in place, the writer rewrites a script shortly after its first write (after its run): the text has to stay
/// for a while, a reload in between would lose it.
async function waitForScriptWrite(page, text) {
    await page.waitForFunction(async text => {
        const written = async () => {
            const root = await navigator.storage.getDirectory();
            const workbooks = await root.getDirectoryHandle('workbooks').catch(() => null);
            for await (const workbook of workbooks?.values() ?? []) {
                if (workbook.kind !== 'directory') continue;
                const scripts = await workbook.getDirectoryHandle('scripts').catch(() => null);
                for await (const script of scripts?.values() ?? []) {
                    if (script.kind === 'file' && script.name.endsWith('.sql') && (await (await script.getFile()).text()).includes(text)) return true;
                }
            }
            return false;
        };
        for (let i = 0; i < 8; ++i) {
            if (!await written()) return false;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        return true;
    }, text, { polling: 100 });
}

/// Wait until no file of the workbooks changed for a second and a half: the writer has nothing left that the page would
/// flush when a reload unloads it. In Firefox a flush cut off by the reload would leave a truncated script.
async function waitForStorageIdle(page) {
    await page.waitForFunction(async () => {
        const latest = async () => {
            let max = 0;
            const walk = async dir => {
                for await (const entry of dir.values()) {
                    if (entry.kind === 'directory') await walk(entry);
                    else max = Math.max(max, (await entry.getFile()).lastModified);
                }
            };
            const root = await navigator.storage.getDirectory();
            const workbooks = await root.getDirectoryHandle('workbooks').catch(() => null);
            if (workbooks != null) await walk(workbooks);
            return max;
        };
        const before = await latest();
        await new Promise(resolve => setTimeout(resolve, 1500));
        return before === await latest();
    }, null, { polling: 100 });
}

/// Is the page wider than the window? A layout for the window has no horizontal overflow.
async function expectNoOverflow(page) {
    const { scrollWidth, width } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, width: window.innerWidth }));
    if (scrollWidth > width) throw new Error(`The page is wider than the window: ${scrollWidth}px > ${width}px`);
}

/// Add a script to the console of the workbook and run it with what it needs, the result shows below the editor
async function runInConsole(page, text) {
    const consoleView = page.getByTestId('workbook-console');
    await consoleView.getByTestId('console-add-script').click();
    // The first script promotes the greeter to a workbook of its own, its files move. The text goes to the moved files.
    await page.waitForURL(url => url.pathname.startsWith('/workbooks/'));
    const editor = consoleView.locator('.cm-content').first();
    await editor.waitFor();
    await editor.click();
    await page.keyboard.insertText(text);
    await consoleView.locator('.cm-content').filter({ hasText: text }).waitFor();
    await page.getByRole('button', { name: /with what it needs$/ }).click();
    await page.locator('[data-testid="execution-status"][data-phase="succeeded"]').waitFor();
}

/// The app starts: the core and Hyper are set up, the page is cross-origin isolated, the console of the greeter shows
async function testAppStartup(page, navigate) {
    await navigate('/');
    const isolated = await page.evaluate(() => globalThis.crossOriginIsolated);
    if (!isolated) throw new Error('The page is not cross-origin isolated, check _headers');
    await waitForStartup(page);
    await page.getByTestId('workbook-console').waitFor();
    await page.getByRole('heading', { name: 'Workbooks' }).first().waitFor();
}

/// A script of the console runs on the embedded Hyper, its result shows, and the script is there after a reload
async function testAppConsole(page, navigate) {
    await navigate('/');
    await waitForStartup(page);
    await runInConsole(page, 'select 42 as answer');
    const consoleView = page.getByTestId('workbook-console');
    await consoleView.getByText('42', { exact: true }).last().waitFor();
    await waitForScriptWrite(page, 'select 42 as answer');
    await waitForStorageIdle(page);
    await navigate();
    await consoleView.locator('.cm-content').filter({ hasText: 'select 42 as answer' }).waitFor();
}

/// The stripe: the Client overlay, the Version overlay and the color scheme
async function testAppChrome(page, navigate) {
    await navigate('/');
    await waitForStartup(page);

    await page.getByRole('button', { name: 'Client' }).click();
    await page.getByText('Logs', { exact: true }).waitFor();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /^Version/ }).click();
    await page.getByText('Current Version').waitFor();
    await page.keyboard.press('Escape');

    const scheme = await page.locator('html').getAttribute('data-color-scheme');
    await page.getByTestId('color-scheme-toggle').click();
    await page.waitForFunction(previous => document.documentElement.dataset.colorScheme !== (previous ?? undefined), scheme);
}

/// A compact window: the dark chrome at the top holds the pages of the rail, the bar of the workbook below it, the
/// workbench opens in a drawer and More lists the service pages
async function testAppNarrow(page, navigate) {
    await navigate('/');
    await waitForStartup(page);
    const drawerButton = page.getByTestId('open-workbench');
    await drawerButton.waitFor();
    const layout = await page.evaluate(() => {
        const chrome = document.querySelector('[data-workbook-chrome]');
        const bar = document.querySelector('[data-workbook-bar]').getBoundingClientRect();
        const rails = [...document.querySelectorAll('nav[aria-label="Areas"]')].filter(rail => rail.getClientRects().length > 0);
        return {
            chromeTop: chrome.getBoundingClientRect().top,
            chromeBottom: chrome.getBoundingClientRect().bottom,
            barTop: bar.top,
            barHeight: bar.height,
            railsInChrome: rails.filter(rail => chrome.contains(rail)).length,
            railsElsewhere: rails.filter(rail => !chrome.contains(rail)).length,
        };
    });
    if (layout.chromeTop > 0) throw new Error(`The chrome is not at the top of the window: ${layout.chromeTop}px`);
    if (Math.abs(layout.barTop - layout.chromeBottom) > 1) throw new Error(`The bar of the workbook is not below the chrome: ${layout.barTop}px`);
    if (layout.barHeight > 48) throw new Error(`The bar of the workbook takes more than a row: ${layout.barHeight}px`);
    if (layout.railsInChrome !== 1 || layout.railsElsewhere > 0) throw new Error('The pages of the rail are not in the chrome alone');
    await expectNoOverflow(page);
    await drawerButton.click();
    await page.getByRole('heading', { name: 'Workbooks' }).last().waitFor();
    await page.keyboard.press('Escape');

    await page.getByTestId('compact-more').click();
    const sheet = page.getByTestId('compact-more-sheet');
    await sheet.locator('[data-rail-page="usage"]').click();
    await page.getByRole('heading', { name: 'Usage', exact: true }).waitFor();
    await expectNoOverflow(page);
}

/// The shell of the embedded Hyper opens from the rail, runs a query, and the query shows in the Client overlay
async function testShell(page, navigate) {
    await navigate('/');
    await waitForStartup(page);
    await page.getByRole('button', { name: 'Shell' }).click();
    const input = page.getByRole('textbox', { name: /Shell input$/ });
    const feed = page.getByRole('log', { name: 'Shell output' });
    await input.waitFor({ state: 'attached' });
    await input.focus();
    await page.keyboard.type('select 42 as answer;');
    await page.keyboard.press('Enter');
    // The result opens in the overlay, the feed has the status line
    const result = page.getByRole('dialog', { name: 'Shell query results' });
    await result.getByRole('gridcell', { name: '42' }).waitFor();
    await feed.getByText('Query completed (1 row)').waitFor({ state: 'attached' });
    await page.keyboard.press('Escape');
    await result.waitFor({ state: 'detached' });

    await page.getByRole('button', { name: 'Client' }).click();
    await page.getByLabel('Query execution history').click();
    await page.getByText(/^succeeded$/i).first().waitFor();
    await page.keyboard.press('Escape');

    // Workbooks leaves the shell for the console
    await page.getByRole('button', { name: 'Workbooks' }).click();
    await page.getByTestId('workbook-console').waitFor();
}

/// The config of the deployment with the mock of Salesforce of DashQL: the setup of a Database.com connection runs as
/// against a service, its requests are answered from the config (src/connections/salesforce/salesforce_api_client_mock.ts)
const MOCK_CONFIG = {
    settings: {},
    connectors: {
        salesforce: {
            auth: { oauthRedirect: 'https://dbdc.studio/oauth.html' },
            mock: {
                enabled: true,
                coreAccess: { createdAt: '2026-01-01T00:00:00Z', accessToken: 'mock-core-token', instanceUrl: 'https://acme.database.com', tokenType: 'Bearer' },
                coreUserInfo: { preferredUsername: 'ada@example.com' },
                dataCloudAccess: {
                    createdAt: '2026-01-01T00:00:00Z',
                    expiresAt: '2099-01-01T00:00:00Z',
                    instanceUrl: 'https://acme.c360a.database.com',
                    tokenType: 'Bearer',
                    jwt: { raw: '', header: { alg: 'none' }, payload: { exp: 4_070_908_800, audienceTenantId: 'mock-tenant' } },
                },
                dataCloudMetadata: {
                    metadata: [{ name: 'Account__dlm', displayName: 'Account', category: 'Profile', primaryKeys: [], fields: [{ name: 'Id__c', displayName: 'Id', type: 'Text', businessType: 'Text' }] }],
                },
            },
        },
    },
    dbcom: { serviceUrl: 'https://acme.database.com', appConsumerKey: 'mock-consumer-key' },
};

/// A Database.com connection starts with the service URL of the config, the user changes it, and it connects
async function testDatabaseComConnection(page, navigate) {
    await page.context().route('**/static/config.json', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(MOCK_CONFIG) }));
    await navigate('/');
    await waitForStartup(page);
    await page.getByRole('button', { name: 'Create connection' }).click();
    const connectors = page.locator('[aria-label="Connection connector"] button');
    await connectors.first().waitFor();
    if (await connectors.count() !== 1 || await connectors.first().textContent() !== 'Database.com') {
        throw new Error(`The app offers other connectors than Database.com: ${await connectors.allTextContents()}`);
    }
    await connectors.first().click();
    const serviceUrl = page.getByTestId('salesforce-instance-url');
    if (await serviceUrl.inputValue() !== 'https://acme.database.com') throw new Error(`The service URL is ${await serviceUrl.inputValue()}`);
    // An invalid service URL doesn't connect
    await serviceUrl.fill('acme');
    await page.getByTestId('connection-setup').click();
    await page.getByText('Service URL must be an http(s) URL').waitFor();
    await serviceUrl.fill('https://acme.database.com');
    await page.getByTestId('connection-setup').click();
    // The settings close once the connection is online, the workbook runs on it
    await page.getByTestId('salesforce-instance-url').waitFor({ state: 'detached' });
    await page.getByRole('navigation', { name: 'Workbook workbench' }).getByText('Database.com', { exact: true }).waitFor();
    // The catalog of the connection loads, the mock answers its queries with the tables of the metadata. Expand the
    // tree of the connection down to its tables, the embedded Hyper stays as it is.
    const tree = page.getByLabel('Connections and catalogs');
    const table = tree.getByText('Account__dlm', { exact: true });
    for (let depth = 0; depth < 6 && !(await table.isVisible()); ++depth) {
        const collapsed = tree.locator('[aria-expanded="false"][aria-label^="Expand "]:not([aria-label="Expand Hyper"]):not([aria-label="Expand hyper"])');
        await collapsed.first().waitFor({ timeout: 10000 }).catch(() => {});
        if (await collapsed.count() > 0) await collapsed.first().click();
    }
    await table.waitFor();
}

/// The redirect page of OAuth without the parameters of a redirect
async function testOAuth(page, navigate) {
    await navigate('/oauth.html');
    await page.getByText('Authorization Failed').waitFor();
}

/// Every service page opens from the rail, says that it shows mock data, and fits the window
async function testServicePages(page, navigate) {
    await navigate('/');
    await waitForStartup(page);
    for (const { id, heading } of SERVICE_PAGES) {
        await page.locator(`[data-rail-page="${id}"]`).click();
        await page.getByRole('heading', { name: heading, exact: true }).waitFor();
        await page.getByTestId('mock-badge').first().waitFor();
        if (await page.locator(`[data-rail-page="${id}"]`).getAttribute('aria-current') !== 'page') {
            throw new Error(`The rail does not mark ${id} as the current page`);
        }
        await expectNoOverflow(page);
    }
    // Workbooks goes back to the workbook that the app opened with
    await page.getByRole('button', { name: 'Workbooks' }).click();
    await page.getByTestId('workbook-console').waitFor();
}

/// A service page opens from its link, the app doesn't move to a workbook
async function testServiceDeepLink(page, navigate) {
    await navigate('/history');
    await waitForStartup(page);
    await page.getByRole('heading', { name: 'Query History', exact: true }).waitFor();
    if (new URL(page.url()).pathname !== '/history') throw new Error(`The app moved to ${page.url()}`);
}

/// The service pages on a phone
async function testServicePagesNarrow(page, navigate) {
    for (const { id, heading } of SERVICE_PAGES) {
        await navigate(`/${id}`);
        await waitForStartup(page);
        await page.getByRole('heading', { name: heading, exact: true }).waitFor();
        await page.getByTestId('mock-badge').first().waitFor();
        await expectNoOverflow(page);
    }
}

const DESKTOP = { viewport: { width: 1280, height: 800 } };
const NARROW = { viewport: { width: 420, height: 860 } };

const PAGE_TESTS = [
    { name: 'app_startup', options: DESKTOP, test: testAppStartup },
    { name: 'app_console', options: DESKTOP, test: testAppConsole },
    { name: 'app_chrome', options: DESKTOP, test: testAppChrome },
    { name: 'app_narrow', options: NARROW, test: testAppNarrow },
    { name: 'shell', options: DESKTOP, test: testShell },
    { name: 'dbcom_connection', options: DESKTOP, test: testDatabaseComConnection },
    { name: 'oauth', options: DESKTOP, test: testOAuth },
    { name: 'service_pages', options: DESKTOP, test: testServicePages },
    { name: 'service_deep_link', options: DESKTOP, test: testServiceDeepLink },
    { name: 'service_pages_narrow', options: NARROW, test: testServicePagesNarrow },
];

/// The release manifest of the version check, the tests don't reach the network
const RELEASE_MANIFEST = JSON.stringify({
    release_id: 'test',
    pub_date: '2026-01-01T00:00:00Z',
    version: '0.0.1',
    git_commit_hash: '0000000',
    git_commit_url: 'https://github.com/ankoh/dbdc-studio',
    update_manifest_url: 'https://get.dbdc.studio/update.json',
    bundles: [],
});

/// An error of a page that is none: the browsers report a ResizeObserver whose callbacks change the observed sizes again
/// as an error event of the window, WebKit's reach Playwright as errors of the page
function isBenignPageError(error) {
    return error.message === 'ResizeObserver loop completed with undelivered notifications.';
}

/// An error of a page with its name and message: WebKit's stacks only list the frames, some are empty
function formatPageError(error) {
    const header = `${error.name ?? 'Error'}: ${error.message ?? ''}`;
    if (!error.stack) return header;
    return error.stack.startsWith(header) ? error.stack : `${header}\n${error.stack}`;
}

/// Run the tests of the pages one after the other, every one in a browser context of its own from `newContext(options)`.
/// `only` limits them to the names it lists. Screenshots of the end of every test go to `outputs`.
export async function runPageTests(newContext, origin, { collectCoverage, outputs, only }) {
    const tests = only == null ? PAGE_TESTS : PAGE_TESTS.filter(test => only.includes(test.name));
    const durations = {};
    const failures = [];
    const failed = new Set();
    const scriptCoverages = [];
    for (const test of tests) {
        const result = await runPageTest(newContext, origin, test, { collectCoverage, outputs });
        durations[test.name] = result.duration;
        scriptCoverages.push(...result.scriptCoverages);
        if (result.failure != null) {
            failures.push(result.failure);
            failed.add(test.name);
        }
    }
    return { durations, failures, failed, passed: tests.length - failures.length, total: tests.length, scriptCoverages };
}

/// Run a test of a page in a browser context of its own
async function runPageTest(newContext, origin, { name, options, test }, { collectCoverage, outputs }) {
    const startedAt = performance.now();
    const scriptCoverages = [];
    let failure = null;
    const context = await newContext(options);
    await context.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
            return kind.startsWith('webgl') ? null : getContext.call(this, kind, ...args);
        };
    });
    const page = context.pages()[0] ?? await context.newPage();
    page.setDefaultTimeout(PAGE_TIMEOUT);
    const errors = [];
    await context.route(url => url.origin !== origin, route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'get.dbdc.studio') {
            return route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: RELEASE_MANIFEST });
        }
        errors.push(`Unexpected request: ${route.request().url()}`);
        return route.abort();
    });
    // The document that a navigation leaves reports the work it is cut off from, e.g. Firefox aborts the requests of its
    // workers and WebKit the reads of OPFS files in flight. The errors count again once the next document committed.
    let leaving = false;
    page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) leaving = false;
    });
    page.on('console', message => {
        if (!leaving && message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', error => { if (!leaving && !isBenignPageError(error)) errors.push(formatPageError(error)); });
    const profiler = collectCoverage ? await context.newCDPSession(page) : null;
    if (profiler) {
        await profiler.send('Profiler.enable');
        await profiler.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    }
    // The counters of the scripts of a document are gone after it navigated, so they are taken before
    const takeCoverage = async () => {
        if (profiler) scriptCoverages.push(...(await profiler.send('Profiler.takePreciseCoverage')).result);
    };
    /// Load a path of the origin, or reload the page without a path
    const navigate = async path => {
        await takeCoverage();
        leaving = true;
        await (path == null ? page.reload({ waitUntil: 'domcontentloaded' }) : page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' }));
    };
    try {
        await test(page, navigate);
        if (errors.length > 0) failure = `${name}: the page logged errors:\n${errors.join('\n')}`;
    } catch (error) {
        failure = `${name}: ${error.stack ?? error.message}${errors.length > 0 ? `\nThe page logged errors:\n${errors.join('\n')}` : ''}`;
    }
    if (outputs) await page.screenshot({ path: join(outputs, `page_${name}.png`) }).catch(() => { });
    await takeCoverage();
    await context.close();
    return { duration: (performance.now() - startedAt) / 1000, failure, scriptCoverages };
}
