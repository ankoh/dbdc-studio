// The proof-of-life page: one check of the DashQL core and one of the embedded Hyper. Each check renders its status
// into data-status ("pending", "ok" or "failed") of its data-testid, the browser tests and the smoke test of the native
// host wait for "ok".
import * as React from 'react';
import { useDashQLCoreSetup } from '@akohn/dashql-react/platform/core_provider';
import { useEmbeddedDatabaseSetup } from '@akohn/dashql-react/platform/embedded_database_provider';

/// The script that the core analyzes
export const PROOF_SCRIPT = `SELECT o.id, c.name
FROM sales.orders o
JOIN crm.customers c ON c.id = o.customer_id
WHERE o.total > 100`;

/// The query that the embedded Hyper runs
export const PROOF_QUERY = 'SELECT 42 AS answer';

type Check<T> = { status: 'pending' } | { status: 'ok'; value: T } | { status: 'failed'; error: string };

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

/// The tables that the core finds in the script
function useCoreCheck(): Check<string[]> {
    const setupCore = useDashQLCoreSetup();
    const [check, setCheck] = React.useState<Check<string[]>>({ status: 'pending' });
    React.useEffect(() => {
        if (setupCore == null) {
            setCheck({ status: 'failed', error: 'no DashQLCoreProvider' });
            return;
        }
        let cancelled = false;
        setupCore('proof')
            .then(core => {
                // Parse and analyze the script against an empty catalog, the references stay unresolved
                const catalog = core.createCatalog();
                const script = core.createScript(catalog);
                try {
                    script.replaceText(PROOF_SCRIPT);
                    script.analyze(true);
                    const tables = script
                        .getAnalyzed()
                        .unpack()
                        .tableReferences.map(ref => ref.tableName)
                        .map(name => [name?.databaseName, name?.schemaName, name?.tableName]
                            .filter(part => part != null && part !== '')
                            .join('.'));
                    if (!cancelled) setCheck({ status: 'ok', value: tables });
                } finally {
                    script.destroy();
                    catalog.destroy();
                }
            })
            .catch((e: unknown) => {
                if (!cancelled) setCheck({ status: 'failed', error: errorText(e) });
            });
        return () => {
            cancelled = true;
        };
    }, [setupCore]);
    return check;
}

interface HyperResult {
    version: string;
    answer: string;
}

/// The version of the embedded Hyper and the answer of the query
function useHyperCheck(): Check<HyperResult> {
    const setupDatabase = useEmbeddedDatabaseSetup();
    const [check, setCheck] = React.useState<Check<HyperResult>>({ status: 'pending' });
    React.useEffect(() => {
        if (setupDatabase == null) {
            setCheck({ status: 'failed', error: 'no EmbeddedDatabaseProvider' });
            return;
        }
        let cancelled = false;
        (async () => {
            const database = await setupDatabase('proof');
            const version = await database.getVersion();
            const connection = await database.connect();
            try {
                const table = await connection.query(PROOF_QUERY);
                const answer = String(table.getChild('answer')?.get(0));
                return { version, answer };
            } finally {
                await connection.close();
            }
        })()
            .then(value => {
                if (!cancelled) setCheck({ status: 'ok', value });
            })
            .catch((e: unknown) => {
                if (!cancelled) setCheck({ status: 'failed', error: errorText(e) });
            });
        return () => {
            cancelled = true;
        };
    }, [setupDatabase]);
    return check;
}

function CheckCard<T>(props: {
    testId: string;
    title: string;
    check: Check<T>;
    children: (value: T) => React.ReactNode;
}): React.ReactElement {
    const { check } = props;
    return (
        <section className="card" data-testid={props.testId} data-status={check.status}>
            <h2>
                <span className={`dot dot-${check.status}`} aria-hidden="true" />
                {props.title}
            </h2>
            {check.status === 'pending' && <p className="muted">Starting…</p>}
            {check.status === 'failed' && <pre className="error">{check.error}</pre>}
            {check.status === 'ok' && props.children(check.value)}
        </section>
    );
}

export function ProofPage(): React.ReactElement {
    const core = useCoreCheck();
    const hyper = useHyperCheck();
    return (
        <main>
            <header>
                <h1>Database.com Studio</h1>
                <p className="muted">
                    {__DBDC_STUDIO_VERSION__} · {__DBDC_STUDIO_GIT_COMMIT__} · {__DBDC_STUDIO_NATIVE__ ? 'native' : 'web'} ·
                    crossOriginIsolated={String(globalThis.crossOriginIsolated)}
                </p>
            </header>
            <CheckCard testId="core-check" title="DashQL core" check={core}>
                {tables => (
                    <>
                        <pre>{PROOF_SCRIPT}</pre>
                        <p>Tables referenced:</p>
                        <ul data-testid="core-tables">
                            {tables.map(table => (
                                <li key={table}>
                                    <code>{table}</code>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </CheckCard>
            <CheckCard testId="hyperdb-check" title="Embedded Hyper (hyperdb-wasm)" check={hyper}>
                {result => (
                    <>
                        <pre>{PROOF_QUERY}</pre>
                        <p>
                            answer = <code data-testid="hyperdb-answer">{result.answer}</code>
                        </p>
                        <p className="muted">
                            {result.version} · hyperdb-wasm {__HYPERDB_WASM_VERSION__}
                        </p>
                    </>
                )}
            </CheckCard>
        </main>
    );
}
