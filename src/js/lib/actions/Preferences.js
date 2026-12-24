import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';

let useAbsoluteTimestamps;
let autoLoadMoreComments;
let showOpenAllButtons;
let collapsedPanels;

ReactNativeOnyx.connect({
    key: ONYXKEYS.PREFERENCES,
    callback: preferences => {
        if (!preferences) {
            return;
        }

        useAbsoluteTimestamps = !!preferences.useAbsoluteTimestamps;
        autoLoadMoreComments = preferences.autoLoadMoreComments || false;
        showOpenAllButtons = preferences.showOpenAllButtons;
        collapsedPanels = preferences.collapsedPanels;
    },
});

/**
 * Return credentials stored by previous versions so they can be migrated once
 * to the background-owned auth store.
 * @param {Object|null} preferences
 * @returns {Object|null}
 */
function getLegacyGitHubAuth(preferences) {
    if (!preferences) {
        return null;
    }

    const {auth, ghToken} = preferences;
    if (auth && auth.type === 'oauth' && auth.token && auth.refreshToken) {
        return auth;
    }

    if (ghToken) {
        return {type: 'pat', token: ghToken};
    }

    return null;
}

/**
 * Remove only credentials from the legacy preferences record.
 *
 * @returns {Promise<void>}
 */
function clearLegacyGitHubAuth() {
    return ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {ghToken: null, auth: null});
}

function getUseAbsoluteTimestamps() {
    return !!useAbsoluteTimestamps;
}

/**
 * @param {Boolean} value
 */
function setUseAbsoluteTimestamps(value) {
    useAbsoluteTimestamps = value;
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {useAbsoluteTimestamps: value});
}

// Defaults to true so users who haven't set the preference keep the original behaviour.
function getAutoLoadMoreComments() {
    return autoLoadMoreComments !== false;
}

/**
 * @param {Boolean} value
 */
function setAutoLoadMoreComments(value) {
    autoLoadMoreComments = value;
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {autoLoadMoreComments: value});
}

// Defaults to true so users who haven't set the preference keep the original behaviour.
function getShowOpenAllButtons() {
    return showOpenAllButtons !== false;
}

/**
 * @param {Boolean} value
 */
function setShowOpenAllButtons(value) {
    showOpenAllButtons = value;
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {showOpenAllButtons: value});
}

/**
 * @param {String} value the name of the theme, which is empty for the default one
 */
function setTheme(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {theme: value});
}

/**
 * @param {Boolean} value
 */
function setShowTodo(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {showTodo: value});
}

/**
 * Records that the user closed the to-do list's getting-started guide, so it no longer opens on its own
 */
function dismissTodoGuide() {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {todoGuideDismissed: true});
}

/**
 * @param {Boolean} value
 */
function setShouldShowPRNumbers(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {shouldShowPRNumbers: value});
}

/**
 * @param {Boolean} value
 */
function setShouldGroupPRsByIssue(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {shouldGroupPRsByIssue: value});
}

/**
 * @param {String} panelKey
 * @returns {Boolean}
 */
function isPanelCollapsed(panelKey) {
    return !!(collapsedPanels && collapsedPanels[panelKey]);
}

/**
 * @param {String} panelKey
 * @param {Boolean} isCollapsed
 */
function setPanelCollapsed(panelKey, isCollapsed) {
    collapsedPanels = {...collapsedPanels, [panelKey]: isCollapsed};
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {collapsedPanels: {[panelKey]: isCollapsed}});
}

/**
 * @param {String} groupKey
 * @param {String[]} order the ids of the panels of that group
 */
function setPanelOrder(groupKey, order) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {panelOrder: {[groupKey]: order}});
}

/**
 * @param {String} tableKey
 * @param {Boolean} isTable
 */
function setTableView(tableKey, isTable) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {tableViews: {[tableKey]: isTable}});
}

/**
 * @param {Boolean} value
 */
function setIsLayoutStacked(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {isLayoutStacked: value});
}

/**
 * @param {Boolean} value whether a long issue column scrolls inside itself instead of growing
 */
function setShouldScrollColumns(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {shouldScrollColumns: value});
}

/**
 * @param {Boolean} value whether issue cards show their status and labels under the title
 */
function setShowCardLabels(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {showCardLabels: value});
}

/**
 * @param {Boolean} value
 */
function setShouldSortPRsByPriority(value) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {shouldSortPRsByPriority: value});
}

/**
 * @param {String} listKey
 * @param {String[]} order the ids of the issues or PRs of that list
 */
function setItemOrder(listKey, order) {
    ReactNativeOnyx.merge(ONYXKEYS.PREFERENCES, {itemOrder: {[listKey]: order}});
}

export {
    setItemOrder,
    setIsLayoutStacked,
    setShouldScrollColumns,
    setShowCardLabels,
    setTableView,
    setPanelOrder,
    isPanelCollapsed,
    setPanelCollapsed,
    getLegacyGitHubAuth,
    clearLegacyGitHubAuth,
    getUseAbsoluteTimestamps,
    setUseAbsoluteTimestamps,
    getAutoLoadMoreComments,
    setAutoLoadMoreComments,
    getShowOpenAllButtons,
    setShowOpenAllButtons,
    dismissTodoGuide,
    setShowTodo,
    setTheme,
    setShouldShowPRNumbers,
    setShouldGroupPRsByIssue,
    setShouldSortPRsByPriority,
};
