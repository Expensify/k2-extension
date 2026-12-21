import _ from 'underscore';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as GitHubOAuth from '../GitHubOAuth';
import * as Preferences from './Preferences';

// The issue sections whose drag-and-drop order is saved, by the title of their panel
const ISSUE_SECTIONS = ['Hourly', 'Daily', 'Weekly', 'Monthly', 'No Priority', 'OldDot'];

/**
 * Signs out of GitHub and clears K2's cached GitHub data while preserving browser-local settings and data.
 *
 * @returns {Promise<void>}
 */
async function signOut() {
    await GitHubOAuth.clearGitHubAuth();
    await ReactNativeOnyx.clear([
        // Keep retired browser-local records in storage when clearing cached GitHub data.
        'todoItems',
        'todoCompanionEvent',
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
