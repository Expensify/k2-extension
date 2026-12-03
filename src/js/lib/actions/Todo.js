import _ from 'underscore';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as API from '../api';
import ksBrowser from '../browser';
import * as FormatPlan from '../todo/formatPlan';
import getPullRequestIssueURLs from '../getPullRequestIssueURLs';
import * as TodoList from '../todo/todoList';

// GitHub labels change rarely, so each issue's priority is looked up again after this long
const PRIORITY_MAX_AGE_MS = 15 * 60 * 1000;

let items = [];
let lastCompanionEvent = 0;
let gitHubPriorities = {};
let isCompanionOnline = false;
let isPolling = false;
const listeners = new Set();

// Saving to Onyx is asynchronous, so the list keeps the current items here and tells the UI about edits right
// away. That lets a new item render and take the keyboard focus before the user types the next key.
function notifyListeners() {
    listeners.forEach(listener => listener());
}

ReactNativeOnyx.connect({
    key: ONYXKEYS.TODO.ITEMS,
    callback: value => {
        const nextItems = value || [];
        if (_.isEqual(nextItems, items)) {
            return;
        }
        items = nextItems;
        notifyListeners();
    },
});

/**
 * Subscribes to changes to the list, for useSyncExternalStore
 *
 * @param {Function} listener
 * @returns {Function} Unsubscribes
 */
function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/**
 * @returns {Object[]}
 */
function getItems() {
    return items;
}

ReactNativeOnyx.connect({
    key: ONYXKEYS.TODO.COMPANION_EVENT,
    callback: value => {
        lastCompanionEvent = value || 0;
    },
});

ReactNativeOnyx.connect({
    key: ONYXKEYS.TODO.GITHUB_PRIORITIES,
    callback: value => {
        gitHubPriorities = value || {};
    },
});

/**
 * Today's date in the user's time zone, YYYY-MM-DD
 *
 * @returns {String}
 */
function getToday() {
    const now = new Date();
    return _.map([now.getFullYear(), now.getMonth() + 1, now.getDate()], part =>
        String(part).padStart(2, '0'),
    ).join('-');
}

/**
 * @param {Object} message
 * @returns {Promise<Object|null>} null when the extension was reloaded and this page can no longer reach it
 */
function sendToBackground(message) {
    try {
        return Promise.resolve(ksBrowser.runtime.sendMessage(message)).catch(() => null);
    } catch (error) {
        return Promise.resolve(null);
    }
}

/**
 * Saves the list and shares it with the companion, which uses it to describe chats on the list
 *
 * @param {Object[]} nextItems
 */
function saveItems(changedItems) {
    const nextItems = TodoList.settleDone(changedItems);
    if (_.isEqual(nextItems, items)) {
        return;
    }
    items = nextItems;
    notifyListeners();
    ReactNativeOnyx.set(ONYXKEYS.TODO.ITEMS, nextItems);
    if (isCompanionOnline) {
        sendToBackground({action: 'todo-companion-list', items: nextItems});
    }
}

/**
 * Clears the items checked off on earlier days, so each day starts with an empty Done section
 */
function dropEarlierDone() {
    saveItems(TodoList.dropEarlierDone(items, getToday()));
}

/**
 * @param {String|null} afterID Insert at the top when null
 * @param {String} html
 * @param {Number} indent
 * @returns {String} The new item's ID
 */
function insertItem(afterID, html, indent) {
    const result = TodoList.insertItem(items, afterID, html, indent);
    saveItems(result.items);
    return result.id;
}

/**
 * @param {String} id
 * @param {Object} changes Any of html, done, indent, priority
 */
function updateItem(id, changes) {
    saveItems(TodoList.updateItem(items, id, changes, getToday()));
}

/**
 * Moves an item with its sub-items so it sits just before another item, or at the end
 *
 * @param {String} id
 * @param {String|null} beforeID
 */
function moveBlock(id, beforeID) {
    saveItems(TodoList.moveBlock(items, id, beforeID));
}

/**
 * Moves an item with its sub-items up or down past its neighbor
 *
 * @param {String} id
 * @param {Boolean} isUp
 */
function shiftBlock(id, isUp) {
    saveItems(TodoList.shiftBlock(items, id, isUp));
}

/**
 * @param {String} id
 */
function deleteItem(id) {
    saveItems(TodoList.deleteItem(items, id));
}

/**
 * Adds a GitHub issue or PR from the dashboard to the top of the list
 *
 * @param {String} url
 * @param {String} title
 */
function addToPlan(url, title) {
    if (TodoList.findItemWithLink(items, url)) {
        return;
    }
    const link = `<a href="${TodoList.escapeHTML(url)}">${TodoList.escapeHTML(TodoList.getGitHubShortName(url) || url)}</a>`;
    insertItem(null, `${link} ${TodoList.escapeHTML(title)}`, 0);
}

/**
 * Applies new AI chat events from the local companion
 *
 * @returns {Promise<Boolean>} Whether the companion is running
 */
function pollCompanion() {
    if (isPolling) {
        return Promise.resolve(isCompanionOnline);
    }
    isPolling = true;
    return sendToBackground({action: 'todo-companion-events', after: lastCompanionEvent})
        .then(response => {
            const wasOnline = isCompanionOnline;
            isCompanionOnline = !!(response && response.isOnline);
            if (!isCompanionOnline) {
                return false;
            }

            // A smaller latest event number means the companion started a new event log, so read it from the start
            if (response.latest < lastCompanionEvent) {
                lastCompanionEvent = 0;
                ReactNativeOnyx.set(ONYXKEYS.TODO.COMPANION_EVENT, 0);
                return true;
            }
            if (!wasOnline) {
                sendToBackground({action: 'todo-companion-list', items});
            }
            if (response.events.length) {
                saveItems(_.reduce(response.events, TodoList.applyCompanionEvent, items));
            }
            if (response.latest !== lastCompanionEvent) {
                lastCompanionEvent = response.latest;
                ReactNativeOnyx.set(ONYXKEYS.TODO.COMPANION_EVENT, response.latest);
            }
            return true;
        })
        .finally(() => {
            isPolling = false;
        });
}

/**
 * The most urgent priority of the issues in a GitHub lookup result
 *
 * @param {Array<Object|null>} results
 * @returns {String|null}
 */
function getMostUrgentPriority(results) {
    const labelNames = _.flatten(
        _.map(_.compact(results), result => _.pluck(result.labels && result.labels.nodes, 'name')),
    );
    return FormatPlan.getPriorityFromLabels(labelNames);
}

/**
 * Looks up the priority labels of the GitHub issues and PRs on the list that haven't been looked up recently.
 * A PR gets the priority of the issues it addresses.
 *
 * @returns {Promise<void>}
 */
async function refreshGitHubPriorities() {
    const now = Date.now();
    const urls = _.uniq(
        _.compact(
            _.map(items, item => {
                const url = TodoList.getGitHubURL(item);
                return url && url.toLowerCase();
            }),
        ),
    );
    const staleURLs = _.filter(
        urls,
        url =>
            !gitHubPriorities[url] || now - gitHubPriorities[url].fetchedAt > PRIORITY_MAX_AGE_MS,
    );
    if (!staleURLs.length) {
        return;
    }

    const results = await API.getLabelsForURLs(staleURLs);
    const issueURLsByPR = {};
    _.each(results, (result, index) => {
        if (!result || !_.has(result, 'body')) {
            return;
        }
        issueURLsByPR[staleURLs[index]] = getPullRequestIssueURLs(result);
    });
    const issueURLs = _.uniq(_.flatten(_.values(issueURLsByPR)));
    const issueResults = issueURLs.length ? await API.getLabelsForURLs(issueURLs) : [];
    const issuesByURL = _.object(issueURLs, issueResults);

    const updates = _.object(
        staleURLs,
        _.map(staleURLs, (url, index) => {
            const linkedIssues = issueURLsByPR[url];
            const priority = linkedIssues
                ? getMostUrgentPriority(_.map(linkedIssues, issueURL => issuesByURL[issueURL]))
                : getMostUrgentPriority([results[index]]);
            return {priority, fetchedAt: now};
        }),
    );
    ReactNativeOnyx.merge(ONYXKEYS.TODO.GITHUB_PRIORITIES, updates);
}

/**
 * @param {Boolean} isMarkdown
 * @returns {String}
 */
function formatPlan(isMarkdown) {
    return FormatPlan.formatPlan(items, gitHubPriorities, getToday(), isMarkdown);
}

/**
 * Sends today's plan to Chronos as the user's 10am, through new.expensify.com
 *
 * @returns {Promise<Object>} {success, url} or {success: false, error}
 */
function send10am() {
    return sendToBackground({action: 'send-10am', html: formatPlan(false)}).then(
        response => response || {success: false, error: 'Reload this page and try again.'},
    );
}

export {
    addToPlan,
    deleteItem,
    dropEarlierDone,
    formatPlan,
    getItems,
    getToday,
    insertItem,
    moveBlock,
    pollCompanion,
    refreshGitHubPriorities,
    send10am,
    shiftBlock,
    subscribe,
    updateItem,
};
