import _ from 'underscore';
import * as messenger from './lib/messenger';
import * as GitHubOAuth from './lib/GitHubOAuth';
import ksBrowser from './lib/browser';
import sendToChronos from './lib/sendToChronos';
import CONST from './CONST';

let inflightRefreshPromise = null;

const {GITHUB_AUTH_STORAGE_KEY, LEGACY_OAUTH_STORAGE_KEY} = GitHubOAuth;
const GITHUB_AUTH_MIGRATED_STORAGE_KEY = 'k2GitHubAuthMigrated';
const REFRESH_SKEW_MS = 5 * 60 * 1000;
const TOKEN_JUST_ISSUED_MS = 30 * 1000;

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
        issuedAt: Date.now(),
    };
}

/**
 * @param {Object|null} authData
 * @returns {boolean}
 */
function isPATAuthData(authData) {
    return !!(authData && authData.type === 'pat' && authData.token);
}

/**
 * @param {Object|null} authData
 * @returns {boolean}
 */
function isOAuthAuthData(authData) {
    return !!(authData && authData.type === 'oauth' && authData.token && authData.refreshToken);
}

/**
 * @param {Object|null} authData
 * @returns {Object|null}
 */
function normalizeAuthData(authData) {
    if (isOAuthAuthData(authData)) {
        return {
            type: 'oauth',
            token: authData.token,
            refreshToken: authData.refreshToken,
            expiresAt: authData.expiresAt || null,
            issuedAt: authData.issuedAt || 0,
        };
    }

    if (isPATAuthData(authData)) {
        return {type: 'pat', token: authData.token};
    }

    return null;
}

/**
 * @param {Object|null} authData
 * @returns {Promise<void>}
 */
function setStoredAuthData(authData) {
    return ksBrowser.storage.local.set({
        [GITHUB_AUTH_STORAGE_KEY]: authData,
        [LEGACY_OAUTH_STORAGE_KEY]: null,
        [GITHUB_AUTH_MIGRATED_STORAGE_KEY]: true,
    });
}

function readAuthStorage() {
    return ksBrowser.storage.local.get([
        GITHUB_AUTH_STORAGE_KEY,
        LEGACY_OAUTH_STORAGE_KEY,
        GITHUB_AUTH_MIGRATED_STORAGE_KEY,
    ]);
}

function authDataFromStorage(result) {
    return normalizeAuthData(result[GITHUB_AUTH_STORAGE_KEY] || result[LEGACY_OAUTH_STORAGE_KEY]);
}

/**
 * @returns {Promise<Object|null>}
 */
async function getStoredAuthData() {
    return authDataFromStorage(await readAuthStorage());
}

/**
 * @param {string|null} rejectedToken
 * @returns {Promise<void>}
 */
async function clearStoredAuthData(rejectedToken = null) {
    if (rejectedToken) {
        const currentAuth = await getStoredAuthData();
        if (!currentAuth || currentAuth.token !== rejectedToken) {
            return;
        }
    }

    await setStoredAuthData(null);
}

/**
 * @param {Object|null} authData
 * @returns {boolean}
 */
function shouldRefreshAuthData(authData) {
    return !!(
        isOAuthAuthData(authData) &&
        authData.expiresAt &&
        Date.now() + REFRESH_SKEW_MS >= authData.expiresAt
    );
}

/**
 * @param {Object|null} authData
 * @returns {Object}
 */
function getAuthState(authData) {
    return {
        authenticated: !!authData,
        authType: authData ? authData.type : null,
    };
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
        .then(async tokenData => {
            const currentAuth = await getStoredAuthData();
            if (!currentAuth || currentAuth.refreshToken !== authData.refreshToken) {
                return null;
            }

            const nextAuthData = authDataFromTokenData(tokenData);
            await setStoredAuthData(nextAuthData);
            return nextAuthData;
        })
        .catch(async error => {
            if (error.isAuthError) {
                await clearStoredAuthData(authData.token);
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
async function getValidGitHubToken(request) {
    let authData = await getStoredAuthData();
    if (!authData) {
        return {success: false, error: 'No GitHub auth data', isAuthError: true};
    }

    if (
        authData.type === 'oauth' &&
        request.rejectedToken &&
        request.rejectedToken !== authData.token
    ) {
        return {success: true, token: authData.token, authType: authData.type};
    }

    if (
        authData.type === 'oauth' &&
        request.forceRefresh &&
        Date.now() - authData.issuedAt < TOKEN_JUST_ISSUED_MS
    ) {
        await clearStoredAuthData(authData.token);
        return {
            success: false,
            error: 'The newly issued OAuth token was rejected',
            isAuthError: true,
        };
    }

    if (authData.type === 'oauth' && (request.forceRefresh || shouldRefreshAuthData(authData))) {
        authData = await refreshStoredAuthData(authData);
        if (!authData) {
            return {success: false, error: 'GitHub auth changed during refresh', isAuthError: true};
        }
    }

    return {success: true, token: authData.token, authType: authData.type};
}

/**
 * @param {Object} request
 * @returns {Promise<Object>}
 */
async function migrateLegacyAuth(request) {
    const result = await readAuthStorage();
    const authData = authDataFromStorage(result);
    if (result[GITHUB_AUTH_MIGRATED_STORAGE_KEY]) {
        return {success: true, ...getAuthState(authData)};
    }

    const legacyAuthData = authData || normalizeAuthData(request.authData);
    if (!legacyAuthData) {
        return {success: true, ...getAuthState(null)};
    }

    await setStoredAuthData(legacyAuthData);
    return {success: true, ...getAuthState(legacyAuthData)};
}

// The local companion that reports AI chat activity for the to-do list, see companion/README.md
const COMPANION_URL = 'http://127.0.0.1:4767';

/**
 * @param {String} feature companion or chronos
 * @returns {Promise<Boolean>}
 */
function hasPermission(feature) {
    return Promise.resolve(
        ksBrowser.permissions.contains({origins: CONST.TODO_OPTIONAL_ORIGINS[feature]}),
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
    }).then(async response => {
        const result = await response.json();
        if (!response.ok) {
            throw new Error(result.error || `Companion responded ${response.status}`);
        }
        return result;
    });
}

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

// Start navigation event publisher
messenger.startNavEventPublisher();

// Listen for OAuth events from content scripts. The background script owns
// extension-wide OAuth storage and refresh coordination; messages wake the MV3
// service worker when Chrome has suspended it.
ksBrowser.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'initiate-oauth') {
        GitHubOAuth.handleOAuthFlow()
            .then(async result => {
                if (!result.success) {
                    sendResponse(result);
                    return;
                }

                await setStoredAuthData(authDataFromTokenData(result.tokenData));
                sendResponse({success: true, authenticated: true, authType: 'oauth'});
            })
            .catch(error => {
                sendResponse({success: false, error: error.message});
            });

        // Let the runtime know we'll send a response asynchronously
        return true;
    }

    if (request.action === 'get-valid-github-token') {
        getValidGitHubToken(request)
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

    if (request.action === 'workday-companion') {
        hasPermission('companion').then(isAllowed => {
            if (!isAllowed) {
                sendResponse({
                    success: false,
                    needsPermission: true,
                    error: 'K2 needs permission to connect to the local companion.',
                });
                return;
            }
            const data = request.data || {};
            const paths = {
                status: '/api/workday/status',
                coverage: '/api/workday/coverage',
                'pr-steps': '/api/workday/pr-steps',
                'vm-queue-health': '/api/workday/vm-queue/health',
                'vm-queue-retest': '/api/workday/vm-queue/retest',
                'vm-queue-pause': '/api/workday/vm-queue/pause',
                'pr-step-save': '/api/workday/pr-step/save',
                'pr-step-verify': '/api/workday/pr-step/verify',
                'pr-step-start': '/api/workday/pr-step/start',
                'pr-evidence': '/api/workday/pr-evidence',
                'coverage-save': '/api/workday/coverage',
                handoff: '/api/workday/handoff',
                budget: '/api/workday/budget',
                'daily-review': '/api/workday/daily-review',
                'approve-spend': '/api/workday/spend-approval',
                start: '/api/workday/start',
                next: '/api/workday/next',
                'continue-source': '/api/workday/continue-source',
                'recheck-comments': '/api/workday/recheck-comments',
                'verify-local': '/api/workday/verify-local',
                'qa-prepare': '/api/workday/qa/prepare',
                'code-prepare': '/api/workday/code/prepare',
                'code-start': '/api/workday/code/start',
                'qa-fixtures': '/api/workday/qa/fixtures',
                pause: '/api/workday/pause',
                'pause-now': '/api/workday/pause-now',
                'dispatch-stop': '/api/workday/dispatch/stop',
                history: `/api/workday/history?search=${encodeURIComponent(data.search || '')}&offset=${encodeURIComponent(data.offset || 0)}`,
                issue: `/api/workday/issue?url=${encodeURIComponent(data.url || '')}&offset=${encodeURIComponent(data.offset || 0)}`,
                'note-add': '/api/workday/notes',
                'note-share': '/api/workday/notes/share',
                'overdue-context': '/api/workday/overdue-context',
                decisions: '/api/workday/decisions',
                'closure-save': '/api/workday/closure/save',
                'closure-sync': '/api/workday/closure/sync',
                'decision-demo': '/api/workday/decision/demo',
                'decision-respond': '/api/workday/decision/respond',
            };
            const path = paths[request.command];
            if (!path) {
                sendResponse({success: false, error: 'Unknown Workday command'});
                return;
            }
            let body;
            if (['start', 'next'].includes(request.command)) {
                body = _.isArray(data) ? {queue: data} : data;
            } else if (
                [
                    'pause',
                    'pause-now',
                    'dispatch-stop',
                    'approve-spend',
                    'continue-source',
                    'recheck-comments',
                    'verify-local',
                    'qa-prepare',
                    'code-prepare',
                    'code-start',
                    'closure-save',
                    'closure-sync',
                    'decision-demo',
                    'decision-respond',
                    'overdue-context',
                    'vm-queue-retest',
                    'vm-queue-pause',
                    'pr-step-save',
                    'pr-step-verify',
                    'pr-step-start',
                    'pr-evidence',
                    'coverage-save',
                    'handoff',
                    'note-add',
                    'note-share',
                ].includes(request.command)
            ) {
                body = data;
            }
            callCompanion(path, body)
                .then(result => sendResponse({success: true, ...result}))
                .catch(error => sendResponse({success: false, error: error.message}));
        });
        return true;
    }

    if (request.action === 'request-permission') {
        if (!CONST.TODO_OPTIONAL_ORIGINS[request.feature]) {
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

    if (request.action === 'get-github-auth-state') {
        getStoredAuthData()
            .then(authData => sendResponse({success: true, ...getAuthState(authData)}))
            .catch(error => sendResponse({success: false, error: error.message}));

        return true;
    }

    if (request.action === 'migrate-legacy-github-auth') {
        migrateLegacyAuth(request)
            .then(sendResponse)
            .catch(error => sendResponse({success: false, error: error.message}));

        return true;
    }

    if (request.action === 'clear-github-auth') {
        clearStoredAuthData(request.rejectedToken)
            .then(() => sendResponse({success: true}))
            .catch(error => sendResponse({success: false, error: error.message}));

        return true;
    }

    return false;
});
