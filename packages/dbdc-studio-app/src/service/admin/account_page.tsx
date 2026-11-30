// Account: the settings of the account, its region, edition and the usage limit of its users. A mock with fake data.
import * as React from 'react';
import * as layouts from '../service_layouts.module.css';

import { useNavigate } from 'react-router-dom';
import { Button, ButtonSize } from '@akohn/dashql-react/components/button';

import { useAppConfig } from '../../config/app_config.js';
import { KeyValueList, Section, ServicePage } from '../service_page.js';
import { ACCOUNT, WINDOW_HOURS, WINDOW_LIMIT } from '../mock_data.js';

export default function AccountPage(): React.ReactElement {
    const navigate = useNavigate();
    // The service URL is the one of the Database.com connections of this app
    const serviceUrl = useAppConfig()?.dbcom?.serviceUrl;
    return (
        <ServicePage id="account" title="Account" description={`The settings of the account ${ACCOUNT.name}`}>
            <Section title="Details" actions={<Button size={ButtonSize.Small}>Edit</Button>}>
                <KeyValueList items={[
                    ['Name', ACCOUNT.name],
                    ['Region', ACCOUNT.region],
                    ['Edition', ACCOUNT.edition],
                    ['Service URL', <span key="url" className={layouts.mono}>{serviceUrl || 'Set in the Database.com connection'}</span>],
                    ['Time zone', ACCOUNT.timezone],
                    ['Time travel', `${ACCOUNT.retentionDays} days`],
                ]} />
            </Section>
            <Section title="Usage limit" actions={<Button size={ButtonSize.Small} onClick={() => navigate('/account-usage')}>Account usage</Button>}>
                <KeyValueList items={[
                    ['Per user', `${WINDOW_LIMIT.toLocaleString('en-US')} instance seconds per window of ${WINDOW_HOURS} hours`],
                    ['Edge', 'Free, the queries that the edge answers don\'t count'],
                ]} />
            </Section>
        </ServicePage>
    );
}
