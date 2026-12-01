import * as React from 'react';
import * as styles from './embed_page.module.css';

import { newConnectionFromParams } from '@akohn/dashql/platform/connections/connection_params';
import {
    QueryExecutionStatus,
    QueryType,
    queryErrorDetails,
    queryIsDone,
    type QueryExecutionState,
} from '@akohn/dashql/platform/query/query_execution_state';
import { stringifyError } from '@akohn/dashql/platform/logger/logger';
import { useRuntime } from '@akohn/dashql-react/hooks';
import { useQueryModel, type QueryModel } from '@akohn/dashql-react/models/query_model';
import { TableColumnHeader } from '@akohn/dashql-react/components/data_table/data_table';
import { TableDetails } from '@akohn/dashql-react/components/query_result/query_result_details';
import { hasQueryProgress } from '@akohn/dashql-react/components/query_progress/query_progress_panel';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { APP_BRAND, BrandLogo } from '../config/brand.js';
import { QueryProgressPanel } from '../results/query_progress_panel.js';
import { QueryResultView } from '../results/query_result_view.js';
import { EmbedRuntimeProvider } from './embed_runtime.js';
import type { EmbedCredentials, EmbedInput, EmbedLink } from './embed_link.js';

// The side panel of a query link: the query as cards in the style of the app. A card with the query, one with its
// progress and the log of the run, and one with the result in the data table of the app, with the plots of its
// columns that the embedded Hyper computes.

/// The state of the page for the browser tests
export interface EmbedState {
    phase: 'missing' | 'unauthorized' | 'unsupported' | 'starting' | 'running' | 'done' | 'failed';
    rowCount?: number;
    columns?: string[];
    error?: string;
}

declare global {
    var __DBDC_EMBED__: EmbedState | undefined;
}

function publish(state: EmbedState) {
    globalThis.__DBDC_EMBED__ = state;
}

const EMBED_QUERY_METADATA = {
    queryType: QueryType.USER_PROVIDED,
    title: 'Shared Query',
    description: null,
    issuer: 'Database.com Studio embed',
    userProvided: true,
};

interface LogLine {
    /// Milliseconds since the page started
    at: number;
    text: string;
    kind: 'step' | 'log' | 'error';
}

export function EmbedPage({ input }: { input: EmbedInput }) {
    const { link, credentials, error } = input;
    let body: React.ReactNode;
    if (link === null) {
        publish({ phase: 'missing' });
        body = <MessageCard kind="error" title="No query" text="This link names no valid query." />;
    } else if (error !== null) {
        publish({ phase: 'failed', error });
        body = <MessageCard kind="error" title="The query can't run" text={error} />;
    } else if (credentials === null) {
        publish({ phase: 'unauthorized' });
        body = (
            <MessageCard
                title="Open this query in Slack or ChatGPT"
                text="The side panel of its card in Slack, or the Database.com Studio app in ChatGPT, runs it with your Database.com login."
            />
        );
    } else if (globalThis.crossOriginIsolated !== true) {
        publish({ phase: 'unsupported' });
        body = (
            <MessageCard
                kind="error"
                title="This client can't run the embedded Hyper"
                text="Open it in the Slack desktop app, or in ChatGPT or Slack in Chrome or Edge."
            />
        );
    } else {
        body = (
            <EmbedRuntimeProvider loading={<MessageCard title="Starting the engine…" text="Loading DashQL and the embedded Hyper." />}>
                <EmbedQuery link={link} credentials={credentials} />
            </EmbedRuntimeProvider>
        );
    }
    return (
        <div className={styles.frame}>
            <TopBar />
            <main className={styles.stage}>
                <QueryCard link={link} />
                {body}
            </main>
        </div>
    );
}

/// The dark chrome of the app above the stage: the wordmark of Database.com and what the panel shows
function TopBar() {
    return (
        <header className={styles.top_bar}>
            <span className={styles.brand} role="img" aria-label={APP_BRAND.displayName}>
                <BrandLogo height={13} ariaHidden />
            </span>
            <span className={styles.top_bar_separator} aria-hidden="true" />
            <span className={styles.top_bar_label}>Query</span>
        </header>
    );
}

function QueryCard({ link }: { link: EmbedLink | null }) {
    return (
        <section className={styles.card}>
            <header className={styles.card_header}>
                <h1 className={styles.title}>{link?.title ?? 'Query'}</h1>
                {link !== null && (
                    <div className={styles.meta}>
                        <span>{new URL(link.org).hostname}</span>
                        <span className={styles.badge}>{link.database}</span>
                    </div>
                )}
            </header>
            {link !== null && (
                <details className={styles.sql}>
                    <summary>SQL</summary>
                    <pre>{link.sql}</pre>
                </details>
            )}
        </section>
    );
}

function MessageCard(props: { title: string; text: string; kind?: 'info' | 'error' }) {
    return (
        <section className={classNames(styles.card, { [styles.card_error]: props.kind === 'error' })}>
            <div className={styles.card_body}>
                <div className={styles.message_title}>{props.title}</div>
                <div className={styles.message_text}>{props.text}</div>
            </div>
        </section>
    );
}

/// The connection to the Hyper of the Data Cloud tenant: Hyper over HTTP with the token of the viewer, the database of
/// the link attached as lakehouse, like the Database.com connector of the app does after its login
function connectionParams(link: EmbedLink, credentials: EmbedCredentials) {
    return {
        hyper: {
            protocol: 'V3_HTTP' as const,
            endpoint: credentials.hyperUrl,
            tls: { clientKeyPath: '', clientCertPath: '', caCertsPath: '' },
            metadata: { authorization: `Bearer ${credentials.token}`, audience: credentials.audience },
            attachedDatabases: [{ path: `hyper.cloud:${link.database}`, alias: 'lakehouse' }],
            queryParameters: { read_after_write_data_consistency: 'on' },
        },
    };
}

function EmbedQuery({ link, credentials }: { link: EmbedLink; credentials: EmbedCredentials }) {
    const runtime = useRuntime();
    const [queryId, setQueryId] = React.useState<number | null>(null);
    const [setupError, setSetupError] = React.useState<string | null>(null);
    const [log, setLog] = React.useState<LogLine[]>([]);
    const started = React.useRef(false);
    const model = useQueryModel(queryId);

    const append = React.useCallback((text: string, kind: LogLine['kind'] = 'log') => {
        setLog(lines => [...lines, { at: Math.round(performance.now()), text, kind }]);
    }, []);

    React.useEffect(() => {
        // Once, also in the strict mode of development
        if (started.current) return;
        started.current = true;
        publish({ phase: 'starting' });
        const run = async () => {
            append(`Connecting to ${new URL(credentials.hyperUrl).hostname}`, 'step');
            const connection = runtime.createConnection(newConnectionFromParams(connectionParams(link, credentials), { active: true }));
            const setup = await runtime.setupConnection(connection.connectionId);
            if (setup.status !== 'succeeded') {
                throw new Error(setup.message ?? `The connection ${setup.status}`);
            }
            append(`Running the query on hyper.cloud:${link.database}`, 'step');
            publish({ phase: 'running' });
            const [id, execution] = runtime.execute(connection.connectionId, {
                query: link.sql,
                metadata: EMBED_QUERY_METADATA,
                analyzeResults: true,
                onLog: message => append(message),
            });
            setQueryId(id);
            const table = await execution;
            append(table == null ? 'The query returned no result' : `Received ${table.numRows.toLocaleString()} rows`, 'step');
        };
        run().catch(error => {
            const message = stringifyError(error);
            append(message, 'error');
            setSetupError(message);
        });
    }, [append, credentials, link, runtime]);

    const query = model?.query ?? null;
    React.useEffect(() => {
        if (setupError !== null) publish({ phase: 'failed', error: setupError });
        else if (query?.status === QueryExecutionStatus.FAILED) publish({ phase: 'failed', error: query.error?.message ?? 'failed' });
        else if (query?.status === QueryExecutionStatus.SUCCEEDED && model?.result != null) {
            publish({ phase: 'done', rowCount: model.result.numRows, columns: model.result.schema.fields.map(f => f.name) });
        }
    }, [model?.result, query, setupError]);

    return (
        <>
            <ProgressCard query={query} log={log} failed={setupError !== null} />
            {query?.status === QueryExecutionStatus.FAILED && <QueryErrorCard query={query} />}
            {model?.computation != null && <ResultCard model={model} />}
        </>
    );
}

function statusLabel(query: QueryExecutionState | null, failed: boolean): { text: string; kind: 'running' | 'ok' | 'error' } {
    if (failed || query?.status === QueryExecutionStatus.FAILED) return { text: 'Failed', kind: 'error' };
    if (query?.status === QueryExecutionStatus.CANCELLED) return { text: 'Cancelled', kind: 'error' };
    if (query?.status === QueryExecutionStatus.SUCCEEDED) return { text: 'Done', kind: 'ok' };
    return { text: 'Running', kind: 'running' };
}

function ProgressCard({ query, log, failed }: { query: QueryExecutionState | null; log: LogLine[]; failed: boolean }) {
    const status = statusLabel(query, failed);
    const done = failed || (query != null && queryIsDone(query.status));
    const start = log[0]?.at ?? 0;
    return (
        <section className={styles.card}>
            <header className={styles.section_header}>
                <h2 className={styles.section_title}>Run</h2>
                <span className={classNames(styles.status, styles[`status_${status.kind}`])}>{status.text}</span>
            </header>
            {query != null && hasQueryProgress(query) && (
                <div className={styles.progress}>
                    <QueryProgressPanel query={query} />
                </div>
            )}
            <details className={styles.log} open={!done || status.kind === 'error'}>
                <summary>Log · {log.length} {log.length === 1 ? 'entry' : 'entries'}</summary>
                <ol>
                    {log.map((line, i) => (
                        <li key={i} className={styles[`log_${line.kind}`]}>
                            <span className={styles.log_time}>{((line.at - start) / 1000).toFixed(2)}s</span>
                            <span className={styles.log_text}>{line.text}</span>
                        </li>
                    ))}
                </ol>
            </details>
        </section>
    );
}

function QueryErrorCard({ query }: { query: QueryExecutionState }) {
    const details = queryErrorDetails(query.error) ?? {};
    return (
        <section className={classNames(styles.card, styles.card_error)}>
            <header className={styles.section_header}>
                <h2 className={styles.section_title}>Error</h2>
            </header>
            <div className={styles.card_body}>
                <div className={styles.error_message}>{query.error?.message ?? 'The query failed'}</div>
                {Object.keys(details).length > 0 && (
                    <table className={styles.error_table}>
                        <tbody>
                            {Object.entries(details).map(([key, value]) => (
                                <tr key={key}>
                                    <th>{key}</th>
                                    <td>{value.includes('\n') ? <pre>{value}</pre> : value}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </div>
        </section>
    );
}

/// The height of the result: the rest of the panel, at least a few rows
function useResultHeight(): number {
    const [height, setHeight] = React.useState(() => Math.max(320, window.innerHeight - 260));
    React.useEffect(() => {
        const update = () => setHeight(Math.max(320, window.innerHeight - 260));
        window.addEventListener('resize', update);
        return () => window.removeEventListener('resize', update);
    }, []);
    return height;
}

function ResultCard({ model }: { model: QueryModel }) {
    const maxHeight = useResultHeight();
    return (
        <section className={classNames(styles.card, styles.result)}>
            <TableDetails
                title="Result"
                computation={model.computation}
                resultTable={model.result}
                fitHeight
                maxHeight={maxHeight}
                table={layout => (
                    <QueryResultView
                        model={model}
                        compact
                        fitHeight={layout.fitHeight}
                        maxHeight={layout.maxHeight}
                        columnHeader={TableColumnHeader.WithColumnPlots}
                    />
                )}
            />
        </section>
    );
}
