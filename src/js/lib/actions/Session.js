import _ from 'underscore';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as GitHubOAuth from '../GitHubOAuth';
import * as Preferences from './Preferences';

// The issue sections whose drag-and-drop order is saved, by the title of their panel
const ISSUE_SECTIONS = ['Hourly', 'Daily', 'Weekly', 'Monthly', 'No Priority', 'OldDot'];

/**
 * Signs out of GitHub and clears K2's cached GitHub data. The to-do list, the preferences, the PR and issue filters,
 * and the order of each issue section belong to this browser rather than the GitHub account, so they're kept. The
 * list also keeps the number of the last AI chat companion event it applied, so signing back in doesn't apply every
 * event again.
 *
 * @returns {Promise<void>}
 */
async function signOut() {
    await GitHubOAuth.clearGitHubAuth();
    await ReactNativeOnyx.clear([
        ONYXKEYS.TODO.ITEMS,
        ONYXKEYS.TODO.COMPANION_EVENT,
        ONYXKEYS.PREFERENCES,
        ONYXKEYS.PRS.CHECKBOXES,
        ONYXKEYS.ISSUES.CHECKBOXES,
        ONYXKEYS.ISSUES.FILTER,
        ..._.map(ISSUE_SECTIONS, section => `${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}${section}`),
    ]);

    // The dashboard signs in with any credentials an older K2 left in the preferences, so they can't be kept
    await Preferences.clearLegacyGitHubAuth();
}

// eslint-disable-next-line import/prefer-default-export
export {signOut};
