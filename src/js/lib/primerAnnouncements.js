// Chromium content scripts cannot register Primer's custom live-region element.
function announce(message, {from, appendTo, politeness = 'polite', delayMs = 0} = {}) {
    const container = appendTo || from?.closest('dialog[open]') || document.body;
    const region = document.createElement('div');
    region.setAttribute('aria-live', politeness);
    region.setAttribute('aria-atomic', 'true');
    Object.assign(region.style, {
        position: 'absolute',
        width: '1px',
        height: '1px',
        overflow: 'hidden',
        clipPath: 'inset(50%)',
    });

    // Register the empty region with assistive technology before inserting the message.
    container.appendChild(region);
    let publishTimer;
    let removalTimer;
    let finish;
    const announcement = new Promise(resolve => {
        finish = resolve;
        publishTimer = setTimeout(() => {
            region.textContent = message;
            removalTimer = setTimeout(() => region.remove(), 5000);
            resolve();
        }, Math.max(100, delayMs));
    });

    return Object.assign(announcement, {
        cancel() {
            clearTimeout(publishTimer);
            clearTimeout(removalTimer);
            region.remove();
            finish();
        },
    });
}

function announceFromElement(element, options) {
    const message = element.getAttribute('aria-label') || element.textContent;
    return announce(message, {from: element, ...options});
}

export {announce, announceFromElement};
