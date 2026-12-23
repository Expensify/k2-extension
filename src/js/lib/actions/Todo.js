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

// The oldest companion that has everything this version of K2 uses, such as holding a request open until there is
// something new
const REQUIRED_COMPANION_VERSION = 6;

/**
 * How the AI chat companion is doing: online, outdated (running, but needs updating), offline (not running), or
 * needsPermission (K2 isn't allowed to connect to it yet)
 */
const COMPANION_STATUS = {
    ONLINE: 'online',
    OUTDATED: 'outdated',
    OFFLINE: 'offline',
    NEEDS_PERMISSION: 'needsPermission',
};

let items = [];
let lastCompanionEvent = 0;
let gitHubPriorities = {};
let isCompanionOnline = false;
let companionStatus = null;
let pendingPoll = null;
const listeners = new Set();

// How long a request to the companion stays open when nothing is new
const COMPANION_WAIT_SECONDS = 20;
// How long to wait before asking again when the companion is offline or out of date
const COMPANION_RETRY_MS = 2000;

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
 * Opens a link from the list in a new tab. A GitHub issue or PR that's already open in a tab is shown there instead.
 *
 * @param {String} url
 */
function openLink(url) {
    if (!TodoList.getGitHubShortName(url)) {
        window.open(url, '_blank', 'noopener');
        return;
    }
    sendToBackground({action: 'open-github-link', url}).then(response => {
        if (response && response.success) {
            return;
        }
        window.open(url, '_blank', 'noopener');
    });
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
 * @param {String[]} ids
 * @param {Number} shift 1 to indent, -1 to outdent
 */
function indentItems(ids, shift) {
    saveItems(TodoList.indentItems(items, ids, shift));
}

/**
 * Moves dragged items with their sub-items next to the item they were dropped on
 *
 * @param {String[]} ids
 * @param {String} targetID
 * @param {Boolean} isAfter
 */
function dropRows(ids, targetID, isAfter) {
    saveItems(TodoList.dropRows(items, ids, targetID, isAfter));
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
 * Adds GitHub issues and PRs from the dashboard to the top of the list in the order given, or a PR under its issue
 *
 * @param {Object[]} entries Each with url, title, and for a PR, issueURLs: the issues it addresses
 */
function addAllToPlan(entries) {
    saveItems(TodoList.addAllToPlan(items, entries));
}

/**
 * Applies new AI chat events from the local companion
 *
 * @param {Number} [wait] Seconds the companion holds the request open when there is nothing new
 * @returns {Promise<String>} One of COMPANION_STATUS
 */
function pollCompanion(wait = 0) {
    if (pendingPoll) {
        return pendingPoll;
    }
    pendingPoll = sendToBackground({
        action: 'todo-companion-events',
        after: lastCompanionEvent,
        wait,
    })
        .then(response => {
            const wasOnline = isCompanionOnline;
            isCompanionOnline = !!(response && response.isOnline);
            if (!isCompanionOnline) {
                companionStatus =
                    response && response.needsPermission
                        ? COMPANION_STATUS.NEEDS_PERMISSION
                        : COMPANION_STATUS.OFFLINE;
                return companionStatus;
            }
            companionStatus =
                (response.version || 1) < REQUIRED_COMPANION_VERSION
                    ? COMPANION_STATUS.OUTDATED
                    : COMPANION_STATUS.ONLINE;

            // A smaller latest event number means the companion started a new event log, so read it from the start
            if (response.latest < lastCompanionEvent) {
                lastCompanionEvent = 0;
                ReactNativeOnyx.set(ONYXKEYS.TODO.COMPANION_EVENT, 0);
                return companionStatus;
            }
            if (!wasOnline) {
                sendToBackground({action: 'todo-companion-list', items});
            }
            if (response.events.length) {
                saveItems(_.reduce(response.events, TodoList.applyCompanionEvent, items));

                // Tells the companion the list now includes these events, which its commands wait for
                sendToBackground({
                    action: 'todo-companion-list',
                    items,
                    applied: response.latest,
                });
            }
            if (response.latest !== lastCompanionEvent) {
                lastCompanionEvent = response.latest;
                ReactNativeOnyx.set(ONYXKEYS.TODO.COMPANION_EVENT, response.latest);
            }
            return companionStatus;
        })
        .finally(() => {
            pendingPoll = null;
        });
    return pendingPoll;
}

/**
 * Keeps the list up to date with the companion, also while the tab is in the background. Chrome slows timers in
 * background tabs to as little as once a minute, so instead of polling on a timer, this asks again as soon as the
 * companion answers. Tabs take turns, so that only one request is open at a time.
 *
 * @param {Function} onStatus Called with one of COMPANION_STATUS after each answer
 * @returns {Function} Stops listening
 */
function listenToCompanion(onStatus) {
    let isStopped = false;
    // Each answer starts the next request
    const listen = async status => {
        if (isStopped) {
            return;
        }
        onStatus(status);
        if (status !== COMPANION_STATUS.ONLINE) {
            await new Promise(resolve => {
                setTimeout(resolve, COMPANION_RETRY_MS);
            });
        }
        const nextStatus = await navigator.locks.request('k2-todo-companion', () => {
            if (isStopped) {
                return status;
            }
            dropEarlierDone();
            return pollCompanion(COMPANION_WAIT_SECONDS);
        });
        listen(nextStatus);
    };
    // The first request doesn't wait for a turn, so the tab knows right away whether the companion is running
    pollCompanion().then(listen);
    return () => {
        isStopped = true;
    };
}

/**
 * The AI chats the companion saw in the last few days, newest first
 *
 * @returns {Promise<Object[]|null>} null when the companion can't be reached
 */
function getRecentChats() {
    return sendToBackground({action: 'todo-companion-chats'}).then(response =>
        response && response.chats ? response.chats : null,
    );
}

/**
 * Links a chat the user picked to a task
 *
 * @param {String} id
 * @param {Object} chat One of getRecentChats()
 */
function linkChat(id, chat) {
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    saveItems(TodoList.linkChat(items, id, chat, time));
}

/**
 * Opens a K2 page in a new tab where the user can allow the site access a feature needs
 *
 * @param {String} feature companion or chronos
 */
function requestPermission(feature) {
    sendToBackground({action: 'request-permission', feature});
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
    // Forgets the issues and PRs no longer on the list. Onyx.merge deletes the keys set to null.
    const removedURLs = _.difference(_.keys(gitHubPriorities), urls);
    if (removedURLs.length) {
        ReactNativeOnyx.merge(
            ONYXKEYS.TODO.GITHUB_PRIORITIES,
            _.object(
                removedURLs,
                _.map(removedURLs, () => null),
            ),
        );
    }

    const staleURLs = _.filter(
        urls,
        url =>
            !gitHubPriorities[url] || now - gitHubPriorities[url].fetchedAt > PRIORITY_MAX_AGE_MS,
    );
    if (!staleURLs.length) {
        return;
    }

    const results = await API.getIssuesAndPullRequests(staleURLs);
    const issueURLsByPR = {};
    _.each(results, (result, index) => {
        if (!result || !_.has(result, 'body')) {
            return;
        }
        issueURLsByPR[staleURLs[index]] = getPullRequestIssueURLs(result);
    });
    const issueURLs = _.uniq(_.flatten(_.values(issueURLsByPR)));
    const issueResults = issueURLs.length ? await API.getIssuesAndPullRequests(issueURLs) : [];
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
 * Sends today's plan to Chronos as the user's 10am, through staging NewDot or else production
 *
 * @returns {Promise<Object>} {success, url}, or {success: false, error} or {success: false, needsPermission: true}
 */
function send10am() {
    return sendToBackground({action: 'send-10am', html: formatPlan(false)}).then(
        response => response || {success: false, error: 'Reload this page and try again.'},
    );
}

export {
    COMPANION_STATUS,
    addAllToPlan,
    deleteItem,
    dropRows,
    dropEarlierDone,
    formatPlan,
    getItems,
    getRecentChats,
    indentItems,
    insertItem,
    linkChat,
    listenToCompanion,
    openLink,
    pollCompanion,
    refreshGitHubPriorities,
    requestPermission,
    send10am,
    shiftBlock,
    subscribe,
    updateItem,
};
