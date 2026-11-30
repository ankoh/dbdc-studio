import * as React from 'react';
import * as styles from './share_on_slack_button.module.css';

import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { SymbolIcon } from '@akohn/dashql-react/components/symbol_icon';
import { useRuntime, useViewSelector } from '@akohn/dashql-react/hooks';
import { ConnectorType } from '@akohn/dashql/platform/connections/connector_info';
import type { ConnectionState } from '@akohn/dashql/platform/connections/connection_state';
import { scriptDisplayName } from '@akohn/dashql/platform/workbook/script_types';
import { stringifyError } from '@akohn/dashql/platform/logger/logger';

import { useAppConfig } from '../../config/app_config.js';
import { useLogger } from '../../host/logger_provider.js';
import { buildQueryLink } from '../../embed/query_link.js';

// Share on Slack: copies the query link of the selected script, which the Slack app turns into a Work Object whose
// side panel runs the script as whoever opens it (docs/design/slack.md). Only a script on a Database.com connection has
// a link: the link names the org, the consumer key and the database of the connection.

const LinkIcon = SymbolIcon('link_16');
const CheckIcon = SymbolIcon('check_16');

/// The origin of the app whose Slack app unfurls the links, while there is only the Slack app of dev
const DEFAULT_LINK_ORIGIN = 'https://dev.dbdc.studio';
/// How long the button says that the link was copied
const FEEDBACK_MS = 2500;

interface Props {
    /// The selected script of the workbook
    scriptKey: number | null;
    /// The connections that the scripts of the workbook run on
    scriptConnections: ReadonlyMap<string, ConnectionState>;
}

type Feedback = { kind: 'copied' } | { kind: 'failed'; reason: string } | null;

export function ShareOnSlackButton({ scriptKey, scriptConnections }: Props): React.ReactElement | null {
    const runtime = useRuntime();
    const logger = useLogger();
    const linkOrigin = useAppConfig()?.slack?.linkOrigin || DEFAULT_LINK_ORIGIN;
    const connectionId = useViewSelector('script', scriptKey, script => script?.connectionId ?? null);
    const fileName = useViewSelector('script', scriptKey, script => script?.fileName ?? null);
    const connection = connectionId == null ? null : scriptConnections.get(connectionId) ?? null;
    const dbcom = connection?.connectorType === ConnectorType.DBCOM && 'dbcom' in connection.params ? connection.params.dbcom : null;
    const [feedback, setFeedback] = React.useState<Feedback>(null);

    React.useEffect(() => {
        if (feedback == null) return;
        const timer = setTimeout(() => setFeedback(null), FEEDBACK_MS);
        return () => clearTimeout(timer);
    }, [feedback]);

    if (scriptKey == null) return null;
    const shareable = dbcom != null;

    const share = async () => {
        if (dbcom == null) return;
        try {
            // The text as it is now, also with edits that weren't run
            const sql = runtime.store.get('script', scriptKey)?.scriptSession.getText() ?? '';
            const link = buildQueryLink(linkOrigin, {
                instanceUrl: dbcom.instanceUrl,
                consumerKey: dbcom.appConsumerKey,
                database: dbcom.databaseName,
                login: dbcom.login,
                sql,
                title: fileName == null ? undefined : scriptDisplayName(fileName),
            });
            await navigator.clipboard.writeText(link);
            setFeedback({ kind: 'copied' });
        } catch (error) {
            const reason = stringifyError(error);
            logger.warn('Copying the Slack link of a script failed', { reason }, 'share_on_slack');
            setFeedback({ kind: 'failed', reason });
        }
    };

    const label = feedback?.kind === 'copied' ? 'Link copied' : feedback?.kind === 'failed' ? 'Not copied' : 'Share on Slack';
    const description = !shareable
        ? 'Only a script on a Database.com connection can be shared on Slack'
        : feedback?.kind === 'failed'
          ? feedback.reason
          : 'Copy the Slack link of this script, paste it into a message';
    return (
        <Button
            size={ButtonSize.Small}
            variant={ButtonVariant.Invisible}
            leadingVisual={feedback?.kind === 'copied' ? CheckIcon : LinkIcon}
            aria-label={description}
            title={description}
            data-testid="share-on-slack"
            data-feedback={feedback?.kind}
            disabled={!shareable}
            onClick={() => void share()}
        >
            <span className={feedback?.kind === 'failed' ? styles.failed : styles.label}>{label}</span>
        </Button>
    );
}
