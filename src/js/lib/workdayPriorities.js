import ReactNativeOnyx from 'react-native-onyx';
import _ from 'underscore';
import ONYXKEYS from '../ONYXKEYS';

const COLUMNS = ['Daily', 'Weekly', 'Monthly'];

function readColumn(name) {
    return new Promise((resolve, reject) => {
        let connection;
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) {
                return;
            }
            settled = true;
            if (connection) {
                ReactNativeOnyx.disconnect(connection);
            }
            reject(new Error(`Could not load the saved ${name} order; no worker started.`));
        }, 5000);
        connection = ReactNativeOnyx.connect({
            key: `${ONYXKEYS.ISSUES.COLLECTION_PRIORITIES}${name}`,
            callback: priorities => {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                Promise.resolve().then(() => ReactNativeOnyx.disconnect(connection));
                resolve(priorities || {});
            },
        });
    });
}

/** Wait for persisted board order before scheduling paid Workday work after a reload. */
export default function readWorkdayPriorities() {
    return Promise.all(_.map(COLUMNS, readColumn)).then(values =>
        Object.fromEntries(_.map(COLUMNS, (name, index) => [name, values[index]])),
    );
}
