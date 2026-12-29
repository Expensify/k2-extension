import React, {useEffect, useRef, useState} from 'react';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';
import * as Session from '../../lib/actions/Session';
import Dropdown from '../../component/dropdown/Dropdown';
import ToggleOpenAll from '../ToggleOpenAll/Toggle';
import ToggleTodo from '../ToggleTodo/Toggle';
import * as Issues from '../../lib/actions/Issues';
import * as PullRequests from '../../lib/actions/PullRequests';

function Toolbar() {
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isStuck, setIsStuck] = useState(false);
    const header = useRef(null);

    // The toolbar gets a shadow once the lists scroll under it
    useEffect(() => {
        const update = () =>
            setIsStuck(window.scrollY > 0 && header.current.getBoundingClientRect().top <= 0);
        update();
        window.addEventListener('scroll', update, {passive: true});
        return () => window.removeEventListener('scroll', update);
    }, []);
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    const isStacked = (preferences || {}).isLayoutStacked !== false;
    const hasCompactCards = !!(preferences || {}).hasCompactCards;
    const tableViews = (preferences || {}).tableViews || {};
    const isEveryListTable =
        !!tableViews.issues && !!tableViews['hot-picks'] && !!tableViews['prs-assigned'];
    const hasAnyTable =
        !!tableViews.issues || !!tableViews['hot-picks'] || !!tableViews['prs-assigned'];
    let layoutLabel = isStacked ? 'Layout: Stacked' : 'Layout: Side by side';
    if (hasAnyTable) {
        layoutLabel = 'Layout: Stacked for Table view';
    }
    let compactState = hasCompactCards ? 'On' : 'Off';
    if (isEveryListTable) {
        compactState = 'not in Table view';
    }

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
        <header className={`k2-toolbar${isStuck ? ' k2-stuck' : ''}`} ref={header}>
            <div className="k2-brand">
                <span className="k2-brand-mark" aria-hidden="true">
                    K2
                </span>
                <h1 className="k2-brand-title">Your work</h1>
            </div>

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
                onClick={refresh}
                disabled={isRefreshing}
                title="Reload every list now"
            >
                {isRefreshing ? 'Refreshing…' : 'Refresh'}
            </button>

            <Dropdown label="Menu">
                {/* A theme is a style sheet that content.js imports. It styles the class k2-theme-<value>. */}
                <select
                    className="k2-chip"
                    aria-label="Theme"
                    value={(preferences || {}).theme || ''}
                    onChange={event => Preferences.setTheme(event.target.value)}
                >
                    <option value="">Theme: Default</option>
                    <option value="minimalist">Theme: Minimalist</option>
                </select>

                <button
                    type="button"
                    className="k2-chip"
                    aria-pressed={isStacked || hasAnyTable ? 'true' : 'false'}
                    disabled={hasAnyTable}
                    title={
                        hasAnyTable
                            ? 'A table needs the full width, so the lists are stacked while one is shown'
                            : 'Put your pull requests and Hot Picks above or below the assigned issues, instead of beside them'
                    }
                    onClick={() => Preferences.setIsLayoutStacked(!isStacked)}
                >
                    {layoutLabel}
                </button>

                <button
                    type="button"
                    className="k2-chip"
                    aria-pressed={hasCompactCards && !isEveryListTable ? 'true' : 'false'}
                    disabled={isEveryListTable}
                    title="Fit more on the screen: smaller cards, and only the title on issue cards"
                    onClick={() => Preferences.setHasCompactCards(!hasCompactCards)}
                >
                    {`Compact cards: ${compactState}`}
                </button>

                <ToggleOpenAll />

                <ToggleTodo />

                <button type="button" onClick={signOut} className="k2-btn k2-btn-quiet">
                    Sign out
                </button>
            </Dropdown>
        </header>
    );
}

Toolbar.displayName = 'Toolbar';

export default Toolbar;
