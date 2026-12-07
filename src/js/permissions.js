import CONST from './CONST';
import ksBrowser from './lib/browser';

// An extension page for granting the optional site access a to-do list feature needs. Browsers only ask for a
// permission after a click on an extension page, not on GitHub where K2 runs, so K2 opens this page in a tab.

const FEATURES = {
    chronos: {
        origins: CONST.TODO_OPTIONAL_ORIGINS.chronos,
        title: 'Let K2 send your 10am',
        reason: 'K2 posts your 10am to your Chronos chat in NewDot, as you, using your NewDot sign-in in this browser. It tries staging.new.expensify.com first, then new.expensify.com. It only runs there when you click Send to Chronos.',
    },
    companion: {
        origins: CONST.TODO_OPTIONAL_ORIGINS.companion,
        title: 'Let K2 connect to the AI chat companion',
        reason: 'The companion runs on your computer and tells K2 which of your AI chats work on which tasks. K2 only uses this access to talk to the companion at http://127.0.0.1:4767.',
    },
};

const feature = FEATURES[new URLSearchParams(window.location.search).get('for')];
const allowButton = document.getElementById('allow');
const result = document.getElementById('result');

function closeSoon() {
    result.textContent = 'Done. Go back to K2; this tab closes on its own.';
    allowButton.hidden = true;
    setTimeout(() => ksBrowser.tabs.getCurrent(tab => tab && ksBrowser.tabs.remove(tab.id)), 1500);
}

if (!feature) {
    allowButton.hidden = true;
    result.textContent = 'There is nothing to allow here.';
} else {
    document.getElementById('title').textContent = feature.title;
    document.getElementById('reason').textContent = feature.reason;
    allowButton.addEventListener('click', () => {
        Promise.resolve(ksBrowser.permissions.request({origins: feature.origins})).then(
            isGranted => {
                if (isGranted) {
                    closeSoon();
                    return;
                }
                result.textContent = 'Not allowed. Click Allow when you want to use it.';
            },
        );
    });
}
