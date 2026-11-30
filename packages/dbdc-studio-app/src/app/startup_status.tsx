// The checks of the startup that the smoke tests of the native host read (packages/dbdc-studio-native/src/smoke.rs):
// `[data-testid="core-check"]` and `[data-testid="hyperdb-check"]` leave `data-status="pending"` for `ok` or `failed`.
// They are hidden, the loading page shows the steps of the setup to the user.
import * as React from 'react';
import { IndicatorStatus } from '@akohn/dashql-react/components/status_indicator';

import type { AppSetupPhase } from './loading/app_setup.js';

type CheckStatus = 'pending' | 'ok' | 'failed';

const HIDDEN: React.CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' };

export function StartupStatus(props: { phase: AppSetupPhase; embeddedDatabaseStatus: IndicatorStatus }): React.ReactElement {
    // The core is set up when the app state is restored, it is the first step of the setup
    const core: CheckStatus = props.phase === 'failed' ? 'failed' : props.phase === 'restoring' ? 'pending' : 'ok';
    const hyperdb: CheckStatus = props.embeddedDatabaseStatus === IndicatorStatus.Succeeded ? 'ok'
        : props.embeddedDatabaseStatus === IndicatorStatus.Failed || props.phase === 'failed' ? 'failed' : 'pending';
    return (
        <div style={HIDDEN} aria-hidden="true">
            <span data-testid="core-check" data-status={core} />
            <span data-testid="hyperdb-check" data-status={hyperdb} />
        </div>
    );
}
