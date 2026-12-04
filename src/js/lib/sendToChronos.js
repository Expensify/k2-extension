import ksBrowser from './browser';

// Expensify employees use staging NewDot day to day, so it's tried before production
const NEWDOT_ORIGINS = ['https://staging.new.expensify.com', 'https://new.expensify.com'];

/**
 * Asks a NewDot tab to send the 10am, retrying while a new tab loads. K2 adds its NewDot script to the tab
 * only to send a 10am, so it isn't a content script.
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
            await ksBrowser.scripting.executeScript({target: {tabId: tabID}, files: ['newdot.js']});
            // eslint-disable-next-line no-await-in-loop -- Sent once the script is in the tab
            return await ksBrowser.tabs.sendMessage(tabID, {action: 'k2-send-chronos', html});
        } catch (error) {
            // The tab is still loading, so the script couldn't be added or hasn't answered yet
            // eslint-disable-next-line no-await-in-loop -- Waits before the next attempt
            await new Promise(resolve => {
                setTimeout(resolve, 500);
            });
        }
    }
    return null;
}

/**
 * Sends the 10am from staging NewDot, or from production when staging can't. Each uses an open tab, or a
 * background tab opened just for this.
 *
 * @param {String} html
 * @returns {Promise<Object>} {success, url} or {success: false, error}
 */
export default async function sendToChronos(html) {
    const errors = [];
    for (const origin of NEWDOT_ORIGINS) {
        let result = null;
        // eslint-disable-next-line no-await-in-loop -- Production is only tried when staging fails
        const tabs = await ksBrowser.tabs.query({url: `${origin}/*`});
        for (const tab of tabs) {
            // eslint-disable-next-line no-await-in-loop -- Only one tab may send, or the 10am would be posted twice
            result = await askTabToSendToChronos(tab.id, html, 1);
            if (result) {
                break;
            }
        }
        if (!result) {
            // eslint-disable-next-line no-await-in-loop -- Production is only tried when staging fails
            const tab = await ksBrowser.tabs.create({url: `${origin}/`, active: false});
            // eslint-disable-next-line no-await-in-loop -- Waits for the tab to load and send
            result = (await askTabToSendToChronos(tab.id, html, 60)) || {
                success: false,
                error: 'The page did not load.',
            };
            // eslint-disable-next-line no-await-in-loop -- Closes the tab before trying the next site
            await ksBrowser.tabs.remove(tab.id);
        }
        if (result.success) {
            return result;
        }
        errors.push(`${new URL(origin).host}: ${result.error}`);
    }
    return {success: false, error: errors.join(' ')};
}

export {NEWDOT_ORIGINS};
