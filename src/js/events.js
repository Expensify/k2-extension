import _ from 'underscore';
import * as messenger from './lib/messenger';
import * as GitHubOAuth from './lib/GitHubOAuth';
import ksBrowser from './lib/browser';

let inflightRefreshPromise = null;

/**
 * @param {Object} tokenData
 * @returns {Object}
 */
function authDataFromTokenData(tokenData) {
    return {
        type: 'oauth',
        token: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        expiresAt: tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : null,
    };
}

/**
 * @param {Object} authData
 * @returns {Object}
 */
function tokenDataFromAuthData(authData) {
    const tokenData = {
        access_token: authData.token,
        refresh_token: authData.refreshToken,
    };

    if (authData.expiresAt) {
        tokenData.expires_in = Math.max(0, Math.floor((authData.expiresAt - Date.now()) / 1000));
    }

    return tokenData;
}

/**
 * @returns {Promise<Object|null>}
 */
function getStoredAuthData() {
    return Promise.resolve(ksBrowser.storage.local.get(GitHubOAuth.OAUTH_STORAGE_KEY)).then(
        result =>
            result && result[GitHubOAuth.OAUTH_STORAGE_KEY]
                ? result[GitHubOAuth.OAUTH_STORAGE_KEY]
                : null,
    );
}

/**
 * @param {Object} authData
 * @returns {Promise<void>}
 */
function setStoredAuthData(authData) {
    return Promise.resolve(
        ksBrowser.storage.local.set({[GitHubOAuth.OAUTH_STORAGE_KEY]: authData}),
    );
}

/**
 * @returns {Promise<void>}
 */
function clearStoredAuthData() {
    return Promise.resolve(ksBrowser.storage.local.remove(GitHubOAuth.OAUTH_STORAGE_KEY));
}

/**
 * @param {Object} authData
 * @returns {boolean}
 */
function isOAuthAuthData(authData) {
    return !!(authData && authData.type === 'oauth' && authData.token && authData.refreshToken);
}

/**
 * @param {Object} authData
 * @returns {boolean}
 */
function shouldRefreshAuthData(authData) {
    if (!isOAuthAuthData(authData) || !authData.expiresAt) {
        return false;
    }

    return Date.now() + 5 * 60 * 1000 >= authData.expiresAt;
}

/**
 * @param {Object} authData
 * @returns {Promise<Object>}
 */
function refreshStoredAuthData(authData) {
    if (inflightRefreshPromise) {
        return inflightRefreshPromise;
    }

    inflightRefreshPromise = GitHubOAuth.refreshToken(authData.refreshToken)
        .then(tokenData => {
            const nextAuthData = authDataFromTokenData(tokenData);
            return setStoredAuthData(nextAuthData).then(() => nextAuthData);
        })
        .catch(error => {
            if (error.isAuthError) {
                return clearStoredAuthData().then(() => {
                    throw error;
                });
            }

            throw error;
        })
        .finally(() => {
            inflightRefreshPromise = null;
        });

    return inflightRefreshPromise;
}

/**
 * @param {Object} request
 * @returns {Promise<Object>}
 */
async function getValidOAuthToken(request) {
    let authData = await getStoredAuthData();

    if (!authData && isOAuthAuthData(request.authData)) {
        authData = request.authData;
        await setStoredAuthData(authData);
    }

    if (!isOAuthAuthData(authData)) {
        return {success: false, error: 'No OAuth auth data', isAuthError: true};
    }

    if (request.forceRefresh || shouldRefreshAuthData(authData)) {
        authData = await refreshStoredAuthData(authData);
    }

    return {success: true, tokenData: tokenDataFromAuthData(authData)};
}

// The local companion that reports AI chat activity for the to-do list, see companion/README.md
const COMPANION_URL = 'http://127.0.0.1:4767';

// Site access the to-do list asks for only when someone uses the feature, from the page in permissions.html
const OPTIONAL_ORIGINS = {
    companion: ['http://127.0.0.1/*'],
    chronos: ['https://new.expensify.com/*'],
};

/**
 * @param {String} feature companion or chronos
 * @returns {Promise<Boolean>}
 */
function hasPermission(feature) {
    return Promise.resolve(
        ksBrowser.permissions.contains({origins: OPTIONAL_ORIGINS[feature]}),
    ).catch(() => false);
}

/**
 * Calls the to-do companion. The custom header keeps web pages from calling it, since they can't send it
 * without a CORS preflight the companion never approves.
 *
 * @param {String} path
 * @param {Object} [body] Sent as JSON in a POST
 * @returns {Promise<Object>}
 */
function callCompanion(path, body) {
    return fetch(`${COMPANION_URL}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {'X-K2-Todo': '1', 'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined,
    }).then(response => {
        if (!response.ok) {
            throw new Error(`Companion responded ${response.status}`);
        }
        return response.json();
    });
}

/**
 * @param {Number} milliseconds
 * @returns {Promise<void>}
 */
function wait(milliseconds) {
    return new Promise(resolve => {
        setTimeout(resolve, milliseconds);
    });
}

/**
 * Adds K2's NewDot script to a tab. It only runs there to send a 10am, so it isn't a content script.
 *
 * @param {Number} tabID
 * @returns {Promise<void>}
 */
function injectNewDotScript(tabID) {
    return Promise.resolve(
        ksBrowser.scripting.executeScript({target: {tabId: tabID}, files: ['newdot.js']}),
    ).then(() => undefined);
}

/**
 * Asks a NewDot tab to send the 10am, retrying while a new tab loads
 *
 * @param {Number} tabID
 * @param {String} html
 * @param {Number} attempts
 * @returns {Promise<Object|null>} null when the tab never answered
 */
async function askTabToSendToChronos(tabID, html, attempts) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        try {
            // eslint-disable-next-line no-await-in-loop -- Each attempt waits for the tab to load, so they run in turn
            await injectNewDotScript(tabID);
            // eslint-disable-next-line no-await-in-loop -- Sent once the script is in the tab
            return await ksBrowser.tabs.sendMessage(tabID, {action: 'k2-send-chronos', html});
        } catch (error) {
            // The tab is still loading, so the script couldn't be added or hasn't answered yet
            // eslint-disable-next-line no-await-in-loop -- Waits before the next attempt
            await wait(500);
        }
    }
    return null;
}

/**
 * Sends the 10am from an open NewDot tab, or from a background tab opened just for this
 *
 * @param {String} html
 * @returns {Promise<Object>}
 */
async function sendToChronos(html) {
    const tabs = await ksBrowser.tabs.query({url: 'https://new.expensify.com/*'});
    for (const tab of tabs) {
        // eslint-disable-next-line no-await-in-loop -- Only one tab may send, or the 10am would be posted twice
        const result = await askTabToSendToChronos(tab.id, html, 1);
        if (result) {
            return result;
        }
    }

    const tab = await ksBrowser.tabs.create({url: 'https://new.expensify.com/', active: false});
    const result = await askTabToSendToChronos(tab.id, html, 60);
    await ksBrowser.tabs.remove(tab.id);
    return result || {success: false, error: 'new.expensify.com did not load.'};
}

// Start navigation event publisher
messenger.startNavEventPublisher();

// Listen for OAuth events from content scripts. The background script owns
// extension-wide OAuth storage and refresh coordination; messages wake the MV3
// service worker when Chrome has suspended it.
const GITHUB_ITEM_URL =
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)(?=$|[/?#])/i;

/**
 * Switches to a tab that's already open on a GitHub issue or PR, preferring one in the sender's window, or opens
 * the link in a new tab next to the sender. GitHub serves a PR at its issue URL too, so either URL matches, as
 * does any page of it, like a PR's Files tab.
 *
 * @param {String} url
 * @param {Object} [senderTab]
 */
async function openGitHubLink(url, senderTab) {
    const getKey = tabURL => {
        const match = (tabURL || '').match(GITHUB_ITEM_URL);
        return match ? `${match[1].toLowerCase()}#${match[2]}` : null;
    };
    const key = getKey(url);
    const tabs = await ksBrowser.tabs.query({url: '*://github.com/*'});
    const openTabs = _.filter(tabs, tab => key && getKey(tab.url) === key);
    const tab =
        _.find(openTabs, openTab => senderTab && openTab.windowId === senderTab.windowId) ||
        openTabs[0];
    if (tab) {
        await ksBrowser.tabs.update(tab.id, {active: true});
        await ksBrowser.windows.update(tab.windowId, {focused: true});
        return;
    }
    await ksBrowser.tabs.create(
        senderTab
            ? {
                  url,
                  windowId: senderTab.windowId,
                  index: senderTab.index + 1,
                  openerTabId: senderTab.id,
              }
            : {url},
    );
}

ksBrowser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'initiate-oauth') {
        GitHubOAuth.handleOAuthFlow()
            .then(result => {
                if (!result.success) {
                    sendResponse(result);
                    return;
                }

                setStoredAuthData(authDataFromTokenData(result.tokenData)).then(() =>
                    sendResponse(result),
                );
            })
            .catch(error => {
                sendResponse({success: false, error: error.message});
            });

        // Let the runtime know we'll send a response asynchronously
        return true;
    }

    if (request.action === 'get-valid-oauth-token') {
        getValidOAuthToken(request)
            .then(result => {
                sendResponse(result);
            })
            .catch(error => {
                sendResponse({
                    success: false,
                    error: error.message,
                    isAuthError: !!error.isAuthError,
                });
            });

        // Let the runtime know we'll send a response asynchronously
        return true;
    }

    if (request.action === 'todo-companion-events') {
        hasPermission('companion').then(isAllowed => {
            if (!isAllowed) {
                sendResponse({isOnline: false, needsPermission: true});
                return;
            }
            callCompanion(`/api/events?after=${request.after === null ? '' : request.after}`)
                .then(result => sendResponse({isOnline: true, ...result}))
                .catch(() => sendResponse({isOnline: false}));
        });
        return true;
    }

    if (request.action === 'todo-companion-list') {
        callCompanion('/api/list', {items: request.items})
            .then(() => sendResponse({isOnline: true}))
            .catch(() => sendResponse({isOnline: false}));
        return true;
    }

    if (request.action === 'todo-companion-chats') {
        callCompanion('/api/chats')
            .then(sendResponse)
            .catch(() => sendResponse(null));
        return true;
    }

    if (request.action === 'request-permission') {
        if (!OPTIONAL_ORIGINS[request.feature]) {
            return false;
        }
        ksBrowser.tabs.create({
            url: ksBrowser.runtime.getURL(`permissions.html?for=${request.feature}`),
        });
        sendResponse({success: true});
        return false;
    }

    if (request.action === 'open-github-link') {
        openGitHubLink(request.url, sender.tab)
            .then(() => sendResponse({success: true}))
            .catch(error => sendResponse({success: false, error: error.message}));
        return true;
    }

    if (request.action === 'send-10am') {
        hasPermission('chronos').then(isAllowed => {
            if (!isAllowed) {
                sendResponse({success: false, needsPermission: true});
                return;
            }
            sendToChronos(request.html)
                .then(sendResponse)
                .catch(error => sendResponse({success: false, error: error.message}));
        });
        return true;
    }

    if (request.action === 'clear-oauth') {
        clearStoredAuthData()
            .then(() => sendResponse({success: true}))
            .catch(error => sendResponse({success: false, error: error.message}));

        return true;
    }

    return false;
});
