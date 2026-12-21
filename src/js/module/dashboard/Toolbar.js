import React, {useState} from 'react';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';
import * as Session from '../../lib/actions/Session';
import Dropdown from '../../component/dropdown/Dropdown';
import ToggleOpenAll from '../ToggleOpenAll/Toggle';
import ToggleTodo from '../ToggleTodo/Toggle';
import * as Issues from '../../lib/actions/Issues';
import * as PullRequests from '../../lib/actions/PullRequests';
import Legend from './Legend';

function Toolbar() {
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isLegendShown, setIsLegendShown] = useState(false);
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    const isStacked = (preferences || {}).isLayoutStacked !== false;

    function refresh() {
        setIsRefreshing(true);
        Promise.all([
            Issues.getAllAssigned(true),
            Issues.getHotPicks(true),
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
            <button
                type="button"
                className="k2-btn"
                onClick={refresh}
                disabled={isRefreshing}
                title="Reload every list now"
            >
                {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>

            <Dropdown label="Menu">
                <button
                    type="button"
                    className="k2-chip"
                    aria-pressed={isStacked ? 'true' : 'false'}
                    title="Put your pull requests and Hot Picks above or below the assigned issues, instead of beside them"
                    onClick={() => Preferences.setIsLayoutStacked(!isStacked)}
                >
                    {isStacked ? 'Layout: Stacked' : 'Layout: Side by side'}
                </button>

                <ToggleOpenAll />

                <ToggleTodo />

                <a
                    className="k2-btn k2-btn-primary"
                    href="https://github.com/Expensify/App/issues/new/choose"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    New App issue
                </a>
                <a
                    className="k2-btn"
                    href="https://github.com/Expensify/Expensify/issues/new/choose"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    New issue
                </a>

                <button
                    type="button"
                    className="k2-btn"
                    aria-expanded={isLegendShown ? 'true' : 'false'}
                    onClick={() => setIsLegendShown(!isLegendShown)}
                >
                    {isLegendShown ? 'Hide legend' : 'Show legend'}
                </button>

                {isLegendShown && <Legend />}

                <button type="button" onClick={signOut} className="k2-btn k2-btn-quiet">
                    Sign out
                </button>
            </Dropdown>
        </header>
    );
}

Toolbar.displayName = 'Toolbar';

export default Toolbar;
