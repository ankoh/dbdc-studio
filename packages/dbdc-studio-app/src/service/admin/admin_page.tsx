// Admin: who may do what in the account. Users, roles and their grants, service accounts and keys, network policies,
// the settings of the account and its audit log. The sections are a list next to the content on a wide window, a phone
// drills into one at a time. A mock with fake data.
import * as React from 'react';
import * as styles from './admin_page.module.css';
import * as layouts from '../service_layouts.module.css';

import { useNavigate, useParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { COMPACT_WIDTH_QUERY, useMediaQuery } from '@akohn/dashql-react/dom/media_query';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { useAppConfig } from '../../config/app_config.js';
import { KeyValueList, ResponsiveTable, Section, ServicePage, StatusLabel, type Column } from '../service_page.js';
import {
    ACCOUNT,
    ADMIN_KEYS,
    ADMIN_ROLES,
    ADMIN_USERS,
    AUDIT_LOG,
    NETWORK_POLICIES,
    formatAgo,
    formatDate,
    formatDateTime,
    type AdminKey,
    type AdminRole,
    type AdminUser,
    type AuditEvent,
} from '../mock_data.js';

type SectionId = 'users' | 'roles' | 'keys' | 'network' | 'account' | 'audit';

const SECTIONS: { id: SectionId; label: string; description: string }[] = [
    { id: 'users', label: 'Users', description: 'The people and the service accounts that log in' },
    { id: 'roles', label: 'Roles', description: 'The hierarchy of the roles and what they may do' },
    { id: 'keys', label: 'Keys & clients', description: 'Key pairs, OAuth clients and access tokens' },
    { id: 'network', label: 'Network policies', description: 'Where the account may be reached from' },
    { id: 'account', label: 'Account', description: 'Region, edition and defaults' },
    { id: 'audit', label: 'Audit log', description: 'Who changed what, and who was denied' },
];

function UsersSection(): React.ReactElement {
    const columns: Column<AdminUser>[] = [
        { key: 'name', header: 'Name', narrow: 'title', render: user => <strong>{user.name}</strong> },
        { key: 'email', header: 'Email', render: user => user.email },
        { key: 'roles', header: 'Roles', narrow: 'hidden', render: user => <span className={layouts.chips}>{user.roles.map(role => <span key={role} className={layouts.chip}>{role}</span>)}</span> },
        { key: 'mfa', header: 'MFA', width: '70px', render: user => user.mfa ? 'MFA' : 'No MFA' },
        { key: 'login', header: 'Last login', width: '100px', render: user => user.lastLoginAt == null ? 'Never' : formatAgo(user.lastLoginAt) },
        {
            key: 'state', header: 'State', width: '100px', narrow: 'trailing', render: user => (
                <StatusLabel status={user.state === 'active' ? 'good' : user.state === 'locked' ? 'critical' : 'neutral'}
                    label={user.state === 'active' ? 'Active' : user.state === 'locked' ? 'Locked' : 'Invited'} />
            ),
        },
    ];
    return (
        <Section title={`${ADMIN_USERS.length} users`} actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary}>Invite user</Button>} flush>
            <ResponsiveTable aria-label="Users" columns={columns} rows={ADMIN_USERS} rowKey={user => user.name} />
        </Section>
    );
}

function RolesSection(): React.ReactElement {
    const [selected, setSelected] = React.useState('ANALYST');
    const role = ADMIN_ROLES.find(candidate => candidate.name === selected)!;
    const depth = (candidate: AdminRole): number => candidate.parent == null ? 0 : 1 + depth(ADMIN_ROLES.find(parent => parent.name === candidate.parent)!);
    const members = ADMIN_USERS.filter(user => user.roles.includes(role.name));
    return (
        <div className={layouts.columns}>
            <Section title="Hierarchy">
                <ul className={styles.role_tree} aria-label="Roles">
                    {ADMIN_ROLES.map(candidate => (
                        <li key={candidate.name}>
                            <button type="button" style={{ paddingLeft: 8 + depth(candidate) * 16 }}
                                className={classNames(styles.role_button, candidate.name === selected && styles.role_selected)}
                                aria-current={candidate.name === selected ? 'true' : undefined}
                                onClick={() => setSelected(candidate.name)}>
                                <span className={layouts.mono}>{candidate.name}</span>
                                <span className={layouts.muted}>{candidate.description}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            </Section>
            <Section title={role.name}>
                <h3 className={layouts.sheet_heading}>Grants</h3>
                <ResponsiveTable
                    aria-label={`Grants of ${role.name}`}
                    columns={[
                        { key: 'object', header: 'Object', mono: true, narrow: 'title', render: grant => grant.object },
                        { key: 'privilege', header: 'Privilege', narrow: 'trailing', render: grant => grant.privilege },
                    ]}
                    rows={role.grants}
                    rowKey={grant => `${grant.object}:${grant.privilege}`}
                />
                <h3 className={classNames(layouts.sheet_heading, styles.members_heading)}>Members</h3>
                <div className={layouts.chips}>
                    {members.length === 0 ? <span className={layouts.muted}>Granted to roles only</span> : members.map(user => <span key={user.name} className={layouts.chip}>{user.name}</span>)}
                </div>
            </Section>
        </div>
    );
}

function KeysSection(): React.ReactElement {
    const columns: Column<AdminKey>[] = [
        { key: 'name', header: 'Name', narrow: 'title', render: key => <strong>{key.name}</strong> },
        { key: 'kind', header: 'Kind', width: '150px', render: key => key.kind },
        { key: 'owner', header: 'Owner', width: '130px', render: key => key.owner },
        { key: 'created', header: 'Created', width: '100px', render: key => formatDate(key.createdAt), narrow: 'hidden' },
        { key: 'used', header: 'Last used', width: '100px', narrow: 'trailing', render: key => key.lastUsedAt == null ? 'Never' : formatAgo(key.lastUsedAt) },
        { key: 'expires', header: 'Expires', width: '100px', render: key => key.expiresAt == null ? 'Never' : formatDate(key.expiresAt) },
        { key: 'rotate', header: '', width: '80px', narrow: 'hidden', render: key => <Button size={ButtonSize.Small} aria-label={`Rotate ${key.name}`}>Rotate</Button> },
    ];
    return (
        <Section title="Keys & clients" actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary}>Add key</Button>} flush>
            <ResponsiveTable aria-label="Keys and clients" columns={columns} rows={ADMIN_KEYS} rowKey={key => key.name} />
        </Section>
    );
}

function NetworkSection(): React.ReactElement {
    return (
        <Section title="Network policies" actions={<Button size={ButtonSize.Small} variant={ButtonVariant.Primary}>New policy</Button>} flush>
            <ResponsiveTable
                aria-label="Network policies"
                columns={[
                    { key: 'name', header: 'Policy', mono: true, narrow: 'title', render: policy => policy.name },
                    { key: 'allowed', header: 'Allowed', mono: true, render: policy => policy.allowed.join(', ') || '—' },
                    { key: 'blocked', header: 'Blocked', mono: true, render: policy => policy.blocked.join(', ') || '—' },
                    { key: 'applies', header: 'Applies to', narrow: 'trailing', render: policy => policy.appliesTo },
                ]}
                rows={NETWORK_POLICIES}
                rowKey={policy => policy.name}
            />
        </Section>
    );
}

function AccountSection(): React.ReactElement {
    // The service URL is the one of the Database.com connections of this app
    const serviceUrl = useAppConfig()?.dbcom?.serviceUrl;
    return (
        <Section title="Account" actions={<Button size={ButtonSize.Small}>Edit</Button>}>
            <KeyValueList items={[
                ['Name', ACCOUNT.name],
                ['Region', ACCOUNT.region],
                ['Edition', ACCOUNT.edition],
                ['Service URL', <span key="url" className={layouts.mono}>{serviceUrl || 'Set in the Database.com connection'}</span>],
                ['Default compute', ACCOUNT.defaultCompute],
                ['Time zone', ACCOUNT.timezone],
                ['Time travel', `${ACCOUNT.retentionDays} days`],
            ]} />
        </Section>
    );
}

function AuditSection(): React.ReactElement {
    const columns: Column<AuditEvent>[] = [
        { key: 'time', header: 'Time', width: '140px', narrow: 'trailing', render: event => formatDateTime(event.time) },
        { key: 'actor', header: 'Actor', width: '120px', narrow: 'title', render: event => event.actor },
        { key: 'action', header: 'Action', width: '170px', mono: true, narrow: 'title', render: event => event.action },
        { key: 'object', header: 'Object', render: event => event.object },
        {
            key: 'result', header: 'Result', width: '100px', render: event => (
                <StatusLabel status={event.result === 'success' ? 'good' : 'critical'} label={event.result === 'success' ? 'Success' : 'Denied'} />
            ),
        },
    ];
    return (
        <Section title="Audit log" flush>
            <ResponsiveTable aria-label="Audit log" columns={columns} rows={AUDIT_LOG} rowKey={event => `${event.time}:${event.action}:${event.object}`} />
        </Section>
    );
}

const SECTION_CONTENT: Record<SectionId, () => React.ReactElement> = {
    users: UsersSection,
    roles: RolesSection,
    keys: KeysSection,
    network: NetworkSection,
    account: AccountSection,
    audit: AuditSection,
};

export default function AdminPage(): React.ReactElement {
    const navigate = useNavigate();
    const compact = useMediaQuery(COMPACT_WIDTH_QUERY);
    const path = useParams()['*'] ?? '';
    const current = SECTIONS.find(section => section.id === path) ?? null;
    // A wide window always shows a section, a phone starts at the list of the sections
    const shown = current ?? (compact ? null : SECTIONS[0]);
    const Content = shown == null ? null : SECTION_CONTENT[shown.id];
    const nav = (
        <nav className={styles.nav} aria-label="Admin sections">
            {SECTIONS.map(section => (
                <button key={section.id} type="button"
                    className={classNames(styles.nav_item, shown?.id === section.id && styles.nav_selected)}
                    aria-current={shown?.id === section.id ? 'page' : undefined}
                    onClick={() => navigate(`/admin/${section.id}`)}>
                    <span className={styles.nav_label}>{section.label}</span>
                    <span className={styles.nav_description}>{section.description}</span>
                </button>
            ))}
        </nav>
    );
    return (
        <ServicePage
            id="admin"
            title={compact && shown != null ? shown.label : 'Admin'}
            description={compact && shown != null ? shown.description : 'Users, roles, keys and the settings of the account acme-analytics'}
            back={compact && shown != null ? { label: 'Admin', onClick: () => navigate('/admin') } : undefined}
        >
            {compact ? (shown == null ? nav : Content != null && <Content />) : (
                <div className={styles.layout}>
                    {nav}
                    <div className={styles.section_content}>{Content != null && <Content />}</div>
                </div>
            )}
        </ServicePage>
    );
}
