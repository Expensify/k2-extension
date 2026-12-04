import _ from 'underscore';
import ksBrowser from './lib/browser';

// Added to a NewDot tab (staging or production), where NewDot keeps the signed-in session, to send the user's 10am to Chronos.

const CHRONOS_ACCOUNT_ID = '10027416';

/**
 * The API server NewDot itself calls. Staging NewDot uses the staging server unless its "Use staging server"
 * switch is off, which NewDot stores as activeServer 'production'. Production NewDot always uses production.
 *
 * @param {String} hostname
 * @param {String} [activeServer]
 * @returns {String}
 */
function getAPIRoot(hostname, activeServer) {
    if (hostname === 'staging.new.expensify.com' && activeServer !== 'production') {
        return 'https://staging.expensify.com/';
    }
    return 'https://www.expensify.com/';
}

/**
 * Opens NewDot's Onyx database without creating it. NewDot expects to create the database itself, so when
 * this browser has never signed in to NewDot the open is cancelled instead of leaving an empty database behind.
 *
 * @returns {Promise<IDBDatabase>}
 */
function openOnyxDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('OnyxDB');
        request.onupgradeneeded = () => request.transaction.abort();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () =>
            reject(new Error(`Sign in to ${window.location.host} in this browser first.`));
    });
}

/**
 * @param {IDBDatabase} db
 * @param {String} key
 * @returns {Promise<*>}
 */
function readOnyxKey(db, key) {
    return new Promise((resolve, reject) => {
        const request = db.transaction('keyvaluepairs').objectStore('keyvaluepairs').get(key);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/**
 * The reportID of the user's DM with Chronos
 *
 * @param {IDBDatabase} db
 * @returns {Promise<String|null>}
 */
function findChronosReportID(db) {
    return new Promise((resolve, reject) => {
        // Every report key starts with report_, and ` is the character after _
        const range = IDBKeyRange.bound('report_', 'report`', false, true);
        const request = db
            .transaction('keyvaluepairs')
            .objectStore('keyvaluepairs')
            .openCursor(range);
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) {
                resolve(null);
                return;
            }
            const report = cursor.value || {};
            const participantIDs = _.keys(report.participants);
            if (
                !report.chatType &&
                !report.parentReportID &&
                participantIDs.length === 2 &&
                _.contains(participantIDs, CHRONOS_ACCOUNT_ID)
            ) {
                resolve(String(report.reportID));
                return;
            }
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * A random positive 63-bit number, the way NewDot makes reportActionIDs
 *
 * @returns {String}
 */
function generateReportActionID() {
    const [high, low] = crypto.getRandomValues(new Uint32Array(2));
    // oxlint-disable-next-line no-bitwise
    return (((BigInt(high) << 32n) | BigInt(low)) >> 1n).toString();
}

/**
 * Posts the 10am in the user's Chronos DM, the same way NewDot's composer does
 *
 * @param {String} html
 * @returns {Promise<Object>}
 */
async function sendToChronos(html) {
    const db = await openOnyxDB();
    try {
        const session = await readOnyxKey(db, 'session');
        if (!session || !session.authToken) {
            throw new Error(`Sign in to ${window.location.host} in this browser first.`);
        }
        const activeServer = await readOnyxKey(db, 'activeServer');
        const reportID = await findChronosReportID(db);
        if (!reportID) {
            throw new Error(
                'K2 could not find your Chronos chat. Send Chronos any message in NewDot, then try again.',
            );
        }

        const body = new FormData();
        _.each(
            {
                authToken: session.authToken,
                email: session.email || '',
                referer: 'ecash',
                platform: 'web',
                api_setCookie: 'false',
                reportID,
                reportActionID: generateReportActionID(),
                reportComment: html,
                clientCreatedTime: new Date().toISOString().replace('T', ' ').replace('Z', ''),
            },
            (value, key) => body.append(key, value),
        );
        const response = await fetch(
            `${getAPIRoot(window.location.hostname, activeServer)}api/AddComment?`,
            {
                method: 'POST',
                body,
                credentials: 'omit',
            },
        );
        const result = await response.json();
        if (result.jsonCode !== 200) {
            throw new Error(
                `NewDot did not accept the message (${result.jsonCode}: ${result.message || 'unknown error'}).`,
            );
        }
        return {success: true, url: `${window.location.origin}/r/${reportID}`};
    } finally {
        db.close();
    }
}

// K2 adds this script to the tab each time it sends a 10am, so the tab only listens once
if (!window.k2IsListeningForChronos) {
    window.k2IsListeningForChronos = true;
    ksBrowser.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action !== 'k2-send-chronos') {
            return false;
        }
        sendToChronos(request.html)
            .then(sendResponse)
            .catch(error => sendResponse({success: false, error: error.message}));

        // Let the runtime know we'll send a response asynchronously
        return true;
    });
}

export default getAPIRoot;
