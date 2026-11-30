// Users and roles: who may log in, and what the roles may do. Two parts as tabs, the users and the roles; the roles
// are a list next to the grants and the members of the selected one. A mock with fake data.
import * as React from 'react';
import * as styles from './users_page.module.css';
import * as layouts from '../service_layouts.module.css';

import { useNavigate, useParams } from 'react-router-dom';
import { Button, ButtonSize, ButtonVariant } from '@akohn/dashql-react/components/button';
import { classNames } from '@akohn/dashql-react/dom/classnames';

import { ResponsiveTable, Section, ServicePage, StatusLabel, type Column } from '../service_page.js';
import { ADMIN_ROLES, ADMIN_USERS, formatAgo, type AdminUser } from '../mock_data.js';

function UsersPart(): React.ReactElement {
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

function RolesPart(): React.ReactElement {
    const [selected, setSelected] = React.useState('ANALYST');
    const role = ADMIN_ROLES.find(candidate => candidate.name === selected)!;
    const members = ADMIN_USERS.filter(user => user.roles.includes(role.name));
    return (
        <div className={layouts.columns}>
            <Section title={`${ADMIN_ROLES.length} roles`}>
                <ul className={styles.role_tree} aria-label="Roles">
                    {ADMIN_ROLES.map(candidate => (
                        <li key={candidate.name}>
                            <button type="button"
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
                        { key: 'object', header: 'Object', narrow: 'title', render: grant => grant.object },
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

/// /users and /users/roles
export default function UsersPage(): React.ReactElement {
    const navigate = useNavigate();
    const part = useParams()['*'] === 'roles' ? 'roles' : 'users';
    return (
        <ServicePage
            id="users"
            title="Users and roles"
            description="Who may log in to the account, and what the roles may do"
            tabs={[
                { key: 'users', label: 'Users', selected: part === 'users', onSelect: () => navigate('/users') },
                { key: 'roles', label: 'Roles', selected: part === 'roles', onSelect: () => navigate('/users/roles') },
            ]}
        >
            {part === 'users' ? <UsersPart /> : <RolesPart />}
        </ServicePage>
    );
}
