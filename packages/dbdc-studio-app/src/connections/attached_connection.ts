import * as React from 'react';

import type { ConnectionState } from '@akohn/dashql/platform/connections/connection_state';
import { useOptionalRuntime } from '@akohn/dashql-react/hooks';
import { createAttachedConnectionParamsForConnector, newConnectionFromParams } from '@akohn/dashql/platform/connections/connection_params';
import { CONNECTOR_INFOS, ConnectorType } from '@akohn/dashql/platform/connections/connector_info';

import { useAppConfig } from '../config/app_config.js';

/// The connectors of the connections that the user attaches next to the embedded Hyper: DBDC Studio connects to
/// Database.com only
export const ATTACHABLE_CONNECTORS = [ConnectorType.DBCOM] as const;

/// Allocate a new connection that the user attaches, the user configures it in its settings. A Database.com connection
/// starts with the service URL and the connected app of the config of the app.
export function useConnectionAttach(): (connector: ConnectorType) => ConnectionState {
    const runtime = useOptionalRuntime();
    const defaults = useAppConfig()?.dbcom;
    return React.useCallback((connector: ConnectorType) => {
        if (runtime == null) throw new Error('the connections need a RuntimeProvider');
        let params = createAttachedConnectionParamsForConnector(runtime.core, CONNECTOR_INFOS[connector]);
        if ('dbcom' in params && params.dbcom != null) {
            params = {
                dbcom: {
                    ...params.dbcom,
                    instanceUrl: params.dbcom.instanceUrl || defaults?.serviceUrl || '',
                    appConsumerKey: params.dbcom.appConsumerKey || defaults?.appConsumerKey || '',
                },
            };
        }
        return runtime.createConnection(newConnectionFromParams(params, { active: true }));
    }, [runtime, defaults]);
}
