import React, {useState} from 'react';
import {useOnyx} from 'react-native-onyx';
import {ActionList, ActionMenu, Button, Heading, LinkButton} from '@primer/react';
import {ProjectRoadmapIcon, SyncIcon, GearIcon, PlusIcon, SignOutIcon} from '@primer/octicons-react';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';
import * as Session from '../../lib/actions/Session';
import ToggleOpenAll from '../ToggleOpenAll/Toggle';
import * as Issues from '../../lib/actions/Issues';
import * as PullRequests from '../../lib/actions/PullRequests';

function Toolbar() {
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    const isStacked = (preferences || {}).isLayoutStacked !== false;

    function refresh() {
        setIsRefreshing(true);
        Promise.all([
            Issues.getAllAssigned(true),
            PullRequests.getReviewing(true),
            PullRequests.getAssigned(true),
        ]).finally(() => setIsRefreshing(false));
    }

    async function signOut() {
        try {
            await Session.signOut();
        } catch (error) {
            console.error('Unable to sign out of K2', error);
            return;
        }

        window.location.reload();
    }

    return (
        <header className="k2-toolbar">
            <div className="k2-brand">
                <span className="k2-brand-mark">
                    <ProjectRoadmapIcon />
                </span>
                <Heading as="h1" className="k2-brand-title">
                    Your work
                </Heading>
            </div>

            <Button
                leadingVisual={SyncIcon}
                loading={isRefreshing}
                onClick={refresh}
                title="Reload every list now"
            >
                Refresh
            </Button>

            <LinkButton
                variant="primary"
                leadingVisual={PlusIcon}
                href="https://github.com/Expensify/App/issues/new/choose"
                target="_blank"
                rel="noopener noreferrer"
            >
                New App issue
            </LinkButton>

            <ActionMenu>
                <ActionMenu.Button leadingVisual={GearIcon}>Board settings</ActionMenu.Button>
                <ActionMenu.Overlay align="end" displayInViewport>
                    <ActionList>
                        <ActionList.Group selectionVariant="multiple">
                            <ActionList.Item
                                selected={isStacked}
                                onSelect={() => Preferences.setIsLayoutStacked(!isStacked)}
                            >
                                Stack panels
                            </ActionList.Item>
                            <ToggleOpenAll />
                        </ActionList.Group>
                        <ActionList.Divider />
                        <ActionList.LinkItem
                            href="https://github.com/Expensify/Expensify/issues/new/choose"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            <ActionList.LeadingVisual>
                                <PlusIcon />
                            </ActionList.LeadingVisual>
                            New Expensify issue
                        </ActionList.LinkItem>
                        <ActionList.Item onSelect={signOut}>
                            <ActionList.LeadingVisual>
                                <SignOutIcon />
                            </ActionList.LeadingVisual>
                            Sign out
                        </ActionList.Item>
                    </ActionList>
                </ActionMenu.Overlay>
            </ActionMenu>
        </header>
    );
}

Toolbar.displayName = 'Toolbar';

export default Toolbar;
