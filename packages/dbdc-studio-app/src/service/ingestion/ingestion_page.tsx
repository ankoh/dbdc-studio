// Ingestion: the pipelines that load data into the tables of the account, from files, object stores, Kafka and
// Salesforce CRM. The list of the pipelines, the detail of one with its runs, files, errors and configuration, and a
// wizard for a new one. A mock with fake data, nothing loads.
import * as React from 'react';
import * as styles from '../service_layouts.module.css';
import * as wizardStyles from './ingestion_page.module.css';

import { useNavigate, useParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { SegmentedControl, SegmentedControlSize } from '@akohn/dashql-react/components/segmented_control';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { KeyValueList, ResponsiveTable, Section, ServicePage, StatTiles, StatusLabel, type Column, type Status } from '../service_page.js';
import { RunStrip } from '../charts.js';
import {
    PIPELINES,
    formatAgo,
    formatBytes,
    formatCount,
    formatDateTime,
    formatDuration,
    type IngestionError,
    type IngestionFile,
    type IngestionPipeline,
    type IngestionRun,
    type IngestionSourceKind,
    type PipelineStatus,
} from '../mock_data.js';

const PIPELINE_STATUS: Record<PipelineStatus, [Status, string]> = {
    healthy: ['good', 'Healthy'],
    lagging: ['warning', 'Lagging'],
    failed: ['critical', 'Failed'],
    paused: ['neutral', 'Paused'],
};

const RUN_STATUS: Record<IngestionRun['status'], [Status, string]> = {
    succeeded: ['good', 'Succeeded'],
    partial: ['warning', 'Partial'],
    failed: ['critical', 'Failed'],
};

const FILE_STATUS: Record<IngestionFile['status'], [Status, string]> = {
    loaded: ['good', 'Loaded'],
    skipped: ['neutral', 'Skipped'],
    failed: ['critical', 'Failed'],
};

function PipelineList(): React.ReactElement {
    const navigate = useNavigate();
    const columns: Column<IngestionPipeline>[] = [
        { key: 'status', header: 'Status', width: '110px', narrow: 'trailing', render: pipeline => <StatusLabel status={PIPELINE_STATUS[pipeline.status][0]} label={PIPELINE_STATUS[pipeline.status][1]} /> },
        { key: 'name', header: 'Pipeline', narrow: 'title', render: pipeline => <strong>{pipeline.name}</strong> },
        { key: 'source', header: 'Source', render: pipeline => pipeline.source },
        { key: 'target', header: 'Target', mono: true, render: pipeline => pipeline.target, narrow: 'hidden' },
        { key: 'mode', header: 'Schedule', render: pipeline => pipeline.schedule, narrow: 'hidden' },
        { key: 'last', header: 'Last load', width: '100px', render: pipeline => formatAgo(pipeline.lastLoadAt) },
        { key: 'rows', header: 'Rows 24h', width: '90px', align: 'end', render: pipeline => `${formatCount(pipeline.rows24h)} rows` },
        { key: 'bytes', header: 'Bytes 24h', width: '90px', align: 'end', render: pipeline => formatBytes(pipeline.bytes24h), narrow: 'hidden' },
        { key: 'errors', header: 'Errors 24h', width: '90px', align: 'end', render: pipeline => pipeline.errors24h === 0 ? '—' : `${pipeline.errors24h} errors` },
    ];
    const rowsToday = PIPELINES.reduce((sum, pipeline) => sum + pipeline.rows24h, 0);
    const failed = PIPELINES.filter(pipeline => pipeline.status === 'failed').length;
    return (
        <ServicePage
            id="ingestion"
            title="Ingestion"
            description="The pipelines that load files, streams and Salesforce CRM into the tables of the account"
            actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary} onClick={() => navigate('/ingestion/new')}>New ingestion</Button>}
        >
            <StatTiles tiles={[
                { label: 'Pipelines', value: String(PIPELINES.length), detail: `${PIPELINES.filter(pipeline => pipeline.status !== 'paused').length} active` },
                { label: 'Rows loaded 24h', value: formatCount(rowsToday) },
                { label: 'Failed pipelines', value: String(failed), status: failed > 0 ? 'critical' : 'good', detail: failed > 0 ? 'erp_upload needs a fix' : 'None' },
                { label: 'Freshness lag', value: '38 min', status: 'warning', detail: 'clickstream_kafka is behind' },
            ]} />
            <Section title="Pipelines" flush>
                <ResponsiveTable
                    aria-label="Pipelines"
                    columns={columns}
                    rows={PIPELINES}
                    rowKey={pipeline => pipeline.id}
                    onRowClick={pipeline => navigate(`/ingestion/${pipeline.id}`)}
                />
            </Section>
        </ServicePage>
    );
}

type DetailTab = 'runs' | 'files' | 'errors' | 'configuration';
const DETAIL_TABS: [DetailTab, string][] = [['runs', 'Runs'], ['files', 'Files'], ['errors', 'Errors'], ['configuration', 'Configuration']];

function PipelineDetail(props: { pipeline: IngestionPipeline }): React.ReactElement {
    const navigate = useNavigate();
    const { pipeline } = props;
    const [tab, setTab] = React.useState<DetailTab>('runs');
    const [paused, setPaused] = React.useState(pipeline.status === 'paused');
    const [status, label] = paused ? PIPELINE_STATUS.paused : PIPELINE_STATUS[pipeline.status === 'paused' ? 'healthy' : pipeline.status];
    const runs = [...pipeline.runs].reverse();
    const runColumns: Column<IngestionRun>[] = [
        { key: 'status', header: 'Status', width: '110px', narrow: 'trailing', render: run => <StatusLabel status={RUN_STATUS[run.status][0]} label={RUN_STATUS[run.status][1]} /> },
        { key: 'started', header: 'Started', narrow: 'title', render: run => formatDateTime(run.startedAt) },
        { key: 'duration', header: 'Duration', width: '100px', align: 'end', render: run => formatDuration(run.durationMs) },
        { key: 'files', header: 'Files', width: '70px', align: 'end', render: run => `${run.files} files` },
        { key: 'rows', header: 'Rows', width: '100px', align: 'end', render: run => `${formatCount(run.rows)} rows` },
    ];
    const fileColumns: Column<IngestionFile>[] = [
        { key: 'status', header: 'Status', width: '100px', narrow: 'trailing', render: file => <StatusLabel status={FILE_STATUS[file.status][0]} label={FILE_STATUS[file.status][1]} /> },
        { key: 'path', header: 'File', mono: true, narrow: 'title', render: file => file.path },
        { key: 'size', header: 'Size', width: '80px', align: 'end', render: file => formatBytes(file.bytes) },
        { key: 'rows', header: 'Rows', width: '90px', align: 'end', render: file => `${formatCount(file.rows)} rows` },
        { key: 'error', header: 'Note', render: file => file.error ?? '' },
    ];
    const errorColumns: Column<IngestionError>[] = [
        { key: 'file', header: 'File', mono: true, narrow: 'title', render: error => error.file },
        { key: 'row', header: 'Row', width: '60px', align: 'end', render: error => `row ${error.row}`, narrow: 'trailing' },
        { key: 'column', header: 'Column', width: '110px', mono: true, render: error => error.column },
        { key: 'message', header: 'Error', render: error => error.message },
        { key: 'value', header: 'Value', mono: true, render: error => error.value },
    ];
    return (
        <ServicePage
            id="ingestion"
            title={pipeline.name}
            description={`${pipeline.source} into ${pipeline.target}`}
            back={{ label: 'Ingestion', onClick: () => navigate('/ingestion') }}
            actions={<>
                <Button size={ButtonSize.Small} onClick={() => setPaused(!paused)}>{paused ? 'Resume' : 'Pause'}</Button>
                <Button size={ButtonSize.Small} variant={ButtonVariant.Primary} disabled={paused}>Run now</Button>
            </>}
        >
            <StatTiles tiles={[
                { label: 'State', value: label, status, detail: `Last load ${formatAgo(pipeline.lastLoadAt)}` },
                { label: 'Rows 24h', value: formatCount(pipeline.rows24h) },
                { label: 'Bytes 24h', value: formatBytes(pipeline.bytes24h) },
                { label: 'Errors 24h', value: String(pipeline.errors24h), status: pipeline.errors24h > 0 ? 'warning' : 'good', detail: pipeline.errors24h > 0 ? 'See Errors' : 'None' },
            ]} />
            <Section title="The last 48 runs">
                <RunStrip
                    aria-label={`The last runs of ${pipeline.name}`}
                    items={pipeline.runs.map(run => ({
                        key: String(run.id),
                        value: run.rows,
                        status: RUN_STATUS[run.status][0] as 'good' | 'warning' | 'critical',
                        label: `${formatDateTime(run.startedAt)} · ${RUN_STATUS[run.status][1]} · ${formatCount(run.rows)} rows in ${formatDuration(run.durationMs)}`,
                    }))}
                />
            </Section>
            <div>
                <SegmentedControl className={styles.tabs} aria-label="Pipeline details" size={SegmentedControlSize.Small} onChange={index => setTab(DETAIL_TABS[index][0])}>
                    {DETAIL_TABS.map(([value, name]) => (
                        <SegmentedControl.Button key={value} selected={tab === value} count={value === 'errors' ? pipeline.errors.length : undefined}>{name}</SegmentedControl.Button>
                    ))}
                </SegmentedControl>
                {tab === 'runs' && (
                    <Section flush>
                        <ResponsiveTable aria-label="Runs" columns={runColumns} rows={runs.slice(0, 20)} rowKey={run => String(run.id)} />
                    </Section>
                )}
                {tab === 'files' && (
                    <Section flush>
                        <ResponsiveTable aria-label="Files" columns={fileColumns} rows={pipeline.files} rowKey={file => file.path}
                            empty={`${pipeline.source} delivers records, not files`} />
                    </Section>
                )}
                {tab === 'errors' && (
                    <Section flush>
                        <ResponsiveTable aria-label="Errors" columns={errorColumns} rows={pipeline.errors} rowKey={error => `${error.file}:${error.row}:${error.column}`}
                            empty="No errors in the last 24 hours" />
                    </Section>
                )}
                {tab === 'configuration' && (
                    <div className={styles.columns}>
                        <Section title="Source and target">
                            <KeyValueList items={[
                                ['Source', pipeline.source],
                                ['Location', <span key="location" className={styles.mono}>{pipeline.sourceDetail}</span>],
                                ['Format', pipeline.format],
                                ['Target', <span key="target" className={styles.mono}>{pipeline.target}</span>],
                                ['Mode', pipeline.mode === 'continuous' ? 'Continuous' : 'Scheduled'],
                                ['Schedule', pipeline.schedule],
                                ['Compute', pipeline.compute],
                                ['On error', 'Skip the row, keep it in Errors'],
                            ]} />
                        </Section>
                        <Section title="Schema mapping" flush>
                            <ResponsiveTable
                                aria-label="Schema mapping"
                                columns={[
                                    { key: 'source', header: 'Source field', mono: true, narrow: 'title', render: row => row.source },
                                    { key: 'target', header: 'Target column', mono: true, render: row => row.target },
                                    { key: 'type', header: 'Type', mono: true, narrow: 'trailing', render: row => row.type },
                                ]}
                                rows={pipeline.mapping}
                                rowKey={row => row.target}
                            />
                        </Section>
                    </div>
                )}
            </div>
        </ServicePage>
    );
}

const SOURCE_KINDS: { kind: IngestionSourceKind; description: string }[] = [
    { kind: 'File upload', description: 'CSV, Parquet or JSON files from this computer' },
    { kind: 'Amazon S3', description: 'New files of a bucket, loaded as they arrive' },
    { kind: 'Google Cloud Storage', description: 'New files of a bucket, loaded as they arrive' },
    { kind: 'Azure Blob', description: 'New files of a container, loaded as they arrive' },
    { kind: 'Kafka', description: 'The records of a topic, streamed' },
    { kind: 'Salesforce CRM', description: 'Objects of an org, synced on a schedule' },
];

const WIZARD_STEPS = ['Source', 'Connect', 'Format', 'Target', 'Schedule'];

/// The columns that the mock infers from the sample of a source
const INFERRED_COLUMNS = [
    { name: 'order_id', type: 'BIGINT', sample: '1001, 1002, 1003' },
    { name: 'customer', type: 'BIGINT', sample: '77, 81, 77' },
    { name: 'ts', type: 'TIMESTAMP', sample: '2026-11-30 08:12:04' },
    { name: 'amount', type: 'NUMERIC(18,2)', sample: '129.90, 15.00' },
    { name: 'currency', type: 'TEXT', sample: 'EUR, USD' },
];

const COLUMN_TYPES = ['BIGINT', 'INTEGER', 'NUMERIC(18,2)', 'DOUBLE', 'TEXT', 'BOOLEAN', 'DATE', 'TIMESTAMP', 'JSON'];

function NewIngestion(): React.ReactElement {
    const navigate = useNavigate();
    const [step, setStep] = React.useState(0);
    const [source, setSource] = React.useState<IngestionSourceKind>('Amazon S3');
    const [types, setTypes] = React.useState(() => INFERRED_COLUMNS.map(column => column.type));
    const [targetMode, setTargetMode] = React.useState<'new' | 'existing'>('new');
    const [writeMode, setWriteMode] = React.useState<'append' | 'merge' | 'replace'>('append');
    const [schedule, setSchedule] = React.useState<'continuous' | 'hourly' | 'daily' | 'manual'>('continuous');
    const last = step === WIZARD_STEPS.length - 1;
    const objectStore = source === 'Amazon S3' || source === 'Google Cloud Storage' || source === 'Azure Blob';
    return (
        <ServicePage
            id="ingestion"
            title="New ingestion"
            description="Load a source into a table of the account in five steps"
            back={{ label: 'Ingestion', onClick: () => navigate('/ingestion') }}
        >
            <ol className={wizardStyles.steps} aria-label="Steps">
                {WIZARD_STEPS.map((name, i) => (
                    <li key={name} className={classNames(i === step && wizardStyles.step_current, i < step && wizardStyles.step_done)} aria-current={i === step ? 'step' : undefined}>
                        <span className={wizardStyles.step_number}>{i < step ? '✓' : i + 1}</span>
                        <span className={wizardStyles.step_name}>{name}</span>
                    </li>
                ))}
            </ol>
            <Section title={`${step + 1}. ${WIZARD_STEPS[step]}`}>
                {step === 0 && (
                    <div className={wizardStyles.choices} role="radiogroup" aria-label="Source">
                        {SOURCE_KINDS.map(({ kind, description }) => (
                            <button key={kind} type="button" role="radio" aria-checked={source === kind}
                                className={classNames(wizardStyles.choice, source === kind && wizardStyles.choice_selected)}
                                onClick={() => setSource(kind)}>
                                <strong>{kind}</strong>
                                <span>{description}</span>
                            </button>
                        ))}
                    </div>
                )}
                {step === 1 && (
                    <div className={styles.form}>
                        {objectStore && <>
                            <label className={styles.field}><span>Bucket</span><input defaultValue="acme-exports" /></label>
                            <label className={styles.field}><span>Prefix</span><input defaultValue="orders/" /></label>
                            <label className={styles.field}><span>Credentials</span>
                                <select defaultValue="role"><option value="role">Storage integration ACME_S3</option><option value="keys">Access keys</option></select>
                            </label>
                        </>}
                        {source === 'Kafka' && <>
                            <label className={styles.field}><span>Brokers</span><input defaultValue="broker-1.acme.internal:9092" /></label>
                            <label className={styles.field}><span>Topic</span><input defaultValue="web.events" /></label>
                            <label className={styles.field}><span>Authentication</span><select defaultValue="sasl"><option value="sasl">SASL/SCRAM</option><option value="mtls">Mutual TLS</option></select></label>
                        </>}
                        {source === 'Salesforce CRM' && <>
                            <label className={styles.field}><span>Org</span><input defaultValue="acme.my.salesforce.com" /></label>
                            <label className={styles.field}><span>Objects</span><input defaultValue="Account, Opportunity" /></label>
                        </>}
                        {source === 'File upload' && (
                            <label className={styles.field}><span>Files</span><input type="file" multiple /></label>
                        )}
                    </div>
                )}
                {step === 2 && (
                    <>
                        <p className={styles.muted}>Inferred from a sample of 1,000 records. Change a type to cast the column on load.</p>
                        <ResponsiveTable
                            aria-label="Inferred columns"
                            columns={[
                                { key: 'name', header: 'Column', mono: true, narrow: 'title', render: row => row.name },
                                {
                                    key: 'type', header: 'Type', width: '180px', narrow: 'trailing', render: row => {
                                        const index = INFERRED_COLUMNS.indexOf(row);
                                        return (
                                            <select className={wizardStyles.type_select} value={types[index]} aria-label={`Type of ${row.name}`}
                                                onChange={event => setTypes(types.map((type, i) => i === index ? event.target.value : type))}>
                                                {COLUMN_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
                                            </select>
                                        );
                                    },
                                },
                                { key: 'sample', header: 'Sample', mono: true, render: row => row.sample },
                            ]}
                            rows={INFERRED_COLUMNS}
                            rowKey={row => row.name}
                        />
                    </>
                )}
                {step === 3 && (
                    <div className={styles.form}>
                        <label className={styles.field}><span>Table</span>
                            <select value={targetMode} onChange={event => setTargetMode(event.target.value as 'new' | 'existing')}>
                                <option value="new">Create a new table</option>
                                <option value="existing">Load into an existing table</option>
                            </select>
                        </label>
                        <label className={styles.field}><span>{targetMode === 'new' ? 'Name' : 'Existing table'}</span>
                            <input defaultValue={targetMode === 'new' ? 'LAKEHOUSE.SALES.ORDERS_V2' : 'LAKEHOUSE.SALES.ORDERS'} />
                        </label>
                        <label className={styles.field}><span>Write</span>
                            <select value={writeMode} onChange={event => setWriteMode(event.target.value as 'append' | 'merge' | 'replace')}>
                                <option value="append">Append the rows</option>
                                <option value="merge">Merge on a key</option>
                                <option value="replace">Replace the table</option>
                            </select>
                        </label>
                        {writeMode === 'merge' && <label className={styles.field}><span>Key</span><input defaultValue="order_id" /></label>}
                    </div>
                )}
                {step === 4 && (
                    <div className={styles.columns}>
                        <div className={styles.form}>
                            <label className={styles.field}><span>Schedule</span>
                                <select value={schedule} onChange={event => setSchedule(event.target.value as typeof schedule)}>
                                    <option value="continuous">Continuously, as data arrives</option>
                                    <option value="hourly">Every hour</option>
                                    <option value="daily">Every day at 02:00 UTC</option>
                                    <option value="manual">Only when run</option>
                                </select>
                            </label>
                            <label className={styles.field}><span>Compute</span>
                                <select defaultValue="INGEST_WH"><option>INGEST_WH</option><option>ANALYTICS_WH</option></select>
                            </label>
                        </div>
                        <KeyValueList items={[
                            ['Source', source],
                            ['Columns', `${INFERRED_COLUMNS.length}, ${types.filter((type, i) => type !== INFERRED_COLUMNS[i].type).length} cast`],
                            ['Target', targetMode === 'new' ? 'New table' : 'Existing table'],
                            ['Write', writeMode],
                            ['Schedule', schedule],
                        ]} />
                    </div>
                )}
            </Section>
            {/* Back and Next stay in reach of the thumb at the bottom of a compact window */}
            <div className={wizardStyles.wizard_buttons}>
                <Button onClick={() => step === 0 ? navigate('/ingestion') : setStep(step - 1)}>{step === 0 ? 'Cancel' : 'Back'}</Button>
                <Button variant={ButtonVariant.Primary} onClick={() => last ? navigate('/ingestion') : setStep(step + 1)}>
                    {last ? 'Create pipeline' : 'Next'}
                </Button>
            </div>
        </ServicePage>
    );
}

export default function IngestionPage(): React.ReactElement {
    const path = useParams()['*'] ?? '';
    if (path === 'new') return <NewIngestion />;
    const pipeline = PIPELINES.find(candidate => candidate.id === path);
    return pipeline != null ? <PipelineDetail key={pipeline.id} pipeline={pipeline} /> : <PipelineList />;
}
