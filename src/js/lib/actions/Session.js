import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as GitHubOAuth from '../GitHubOAuth';

/**
 * Signs out of GitHub and clears K2's data, except the to-do list. The list only lives in this browser, and it keeps
 * the number of the last AI chat companion event it applied so signing back in doesn't apply every event again.
 *
 * @returns {Promise<void>}
 */
async function signOut() {
    await GitHubOAuth.clearGitHubAuth();
    await ReactNativeOnyx.clear([ONYXKEYS.TODO.ITEMS, ONYXKEYS.TODO.COMPANION_EVENT]);
}

// eslint-disable-next-line import/prefer-default-export
export {signOut};
