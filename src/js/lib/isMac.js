const NON_MAC_PLATFORM = /win|linux|x11/i;

/**
 * Whether the browser runs on a Mac. Only a platform that clearly names another OS counts as not a Mac, so a
 * browser that hides its platform counts as a Mac.
 *
 * @param {Object} [nav] The browser's navigator object
 * @returns {Boolean}
 */
export default function isMac(nav = globalThis.navigator) {
    if (!nav) {
        return true;
    }
    const platform = (nav.userAgentData && nav.userAgentData.platform) || nav.platform || '';
    return !NON_MAC_PLATFORM.test(platform);
}

// vim: set expandtab tabstop=4 shiftwidth=4:
