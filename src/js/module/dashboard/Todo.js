import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';
import TodoItem from '../../component/todo/TodoItem';

const propTypes = {
    /** Priority by lowercase GitHub URL */
    gitHubPriorities: PropTypes.objectOf(PropTypes.object),

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,
    }),
};
const defaultProps = {
    gitHubPriorities: {},
    preferences: {},
};

const COMPANION_POLL_MS = 2000;

/**
 * @param {String} html
 * @returns {String}
 */
function getPlainText(html) {
    return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body.textContent;
}
const COMPANION_SETUP_URL =
    'https://github.com/Expensify/k2-extension/blob/main/companion/README.md';

function TodoPanel(props) {
    const items = useSyncExternalStore(Todo.subscribe, Todo.getItems);
    const [isCompanionOnline, setIsCompanionOnline] = useState(null);
    const [focusRequest, setFocusRequest] = useState(null);
    const [draggingID, setDraggingID] = useState(null);
    const [notice, setNotice] = useState('');
    const [tenAM, setTenAM] = useState({isOpen: false, phase: 'idle'});
    const noticeTimer = useRef(null);
    const isShown = props.preferences.showTodo !== false;

    useEffect(() => {
        if (!isShown) {
            return undefined;
        }
        const poll = () => {
            if (document.visibilityState !== 'visible') {
                return;
            }
            Todo.dropEarlierDone();
            Todo.pollCompanion().then(setIsCompanionOnline);
        };
        poll();
        const interval = setInterval(poll, COMPANION_POLL_MS);
        return () => clearInterval(interval);
    }, [isShown]);

    const gitHubURLs = _.compact(_.map(items, TodoList.getGitHubURL)).join(' ');
    useEffect(() => {
        if (!isShown) {
            return undefined;
        }
        const refresh = () =>
            Todo.refreshGitHubPriorities().catch(error =>
                console.error('K2: could not look up to-do priorities', error),
            );
        const timeout = setTimeout(refresh, 1000);
        const interval = setInterval(refresh, 5 * 60 * 1000);
        return () => {
            clearTimeout(timeout);
            clearInterval(interval);
        };
    }, [isShown, gitHubURLs]);

    useEffect(() => () => clearTimeout(noticeTimer.current), []);

    if (!isShown) {
        return null;
    }

    function showNotice(message) {
        clearTimeout(noticeTimer.current);
        setNotice(message);
        noticeTimer.current = setTimeout(() => setNotice(''), 6000);
    }

    function send() {
        setTenAM({isOpen: true, phase: 'sending'});
        Todo.send10am().then(result =>
            setTenAM(
                result.success
                    ? {isOpen: true, phase: 'sent', url: result.url}
                    : {isOpen: true, phase: 'failed', error: result.error},
            ),
        );
    }

    function copy() {
        navigator.clipboard.writeText(Todo.formatPlan(true)).then(
            () => setTenAM({isOpen: true, phase: 'copied'}),
            () => setTenAM({isOpen: true, phase: 'failed', error: 'Your browser blocked copying.'}),
        );
    }

    const doneStart = TodoList.getDoneStart(items);
    const lastToDoID = doneStart ? items[doneStart - 1].id : null;
    const renderItem = (item, index) => (
        <TodoItem
            key={item.id}
            item={item}
            isInDoneSection={index >= doneStart}
            previousID={index > 0 ? items[index - 1].id : null}
            nextID={index < items.length - 1 ? items[index + 1].id : null}
            gitHubPriorities={props.gitHubPriorities}
            focusRequest={focusRequest}
            onRequestFocus={(id, isAtStart) => setFocusRequest(id ? {id, isAtStart} : null)}
            draggingID={draggingID}
            onDrag={setDraggingID}
            onNotice={showNotice}
        />
    );

    // Finished sub-items whose parent isn't done yet show under their parent's name
    let groupName = null;
    const doneRows = _.flatten(
        _.map(items.slice(doneStart), (item, offset) => {
            const row = renderItem(item, doneStart + offset);
            if (!item.doneParentID) {
                groupName = item.indent ? groupName : null;
                return [row];
            }
            const parent = _.findWhere(items, {id: item.doneParentID});
            const name = getPlainText(parent ? parent.html : item.doneParentHTML);
            const rows =
                name === groupName
                    ? [row]
                    : [
                          <li key={`group-${item.id}`} className="k2-todo-done-group">
                              {name}
                          </li>,
                          row,
                      ];
            groupName = name;
            return rows;
        }),
        true,
    );

    return (
        <div className="panel k2-todo mb-3">
            <h3 className="panel-title panel-title-with-actions">
                <span>To do</span>
                <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!items.length}
                    aria-expanded={tenAM.isOpen}
                    onClick={() => setTenAM({isOpen: !tenAM.isOpen, phase: 'idle'})}
                >
                    Preview 10am
                </button>
            </h3>

            <div className="k2-todo-body">
                <p className="k2-todo-prompt">
                    Write and update your prioritized plan for the day here, and work through it
                    from the top. Checked items move to Done. When it&apos;s ready, preview it as
                    your 10am.
                </p>

                {tenAM.isOpen && (
                    <div className="k2-todo-preview">
                        <p className="k2-todo-preview-help">
                            This is your 10am: what you&apos;ve done so far, then what&apos;s left
                            in order. Send it to your Chronos chat on new.expensify.com, or copy it
                            and send it yourself.
                        </p>
                        <pre>{Todo.formatPlan(true)}</pre>
                        <div className="k2-todo-preview-actions">
                            <button
                                type="button"
                                className="btn btn-sm btn-primary"
                                disabled={tenAM.phase === 'sending' || tenAM.phase === 'sent'}
                                onClick={send}
                            >
                                {tenAM.phase === 'sending' ? 'Sending…' : 'Send to Chronos'}
                            </button>
                            <button type="button" className="btn btn-sm" onClick={copy}>
                                Copy
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setTenAM({isOpen: false, phase: 'idle'})}
                            >
                                Close
                            </button>
                            {tenAM.phase === 'sent' && (
                                <span className="k2-todo-preview-status">
                                    Sent to Chronos.{' '}
                                    <a href={tenAM.url} target="_blank" rel="noreferrer noopener">
                                        View in NewDot
                                    </a>
                                </span>
                            )}
                            {tenAM.phase === 'copied' && (
                                <span className="k2-todo-preview-status">
                                    Copied. Paste it in your Chronos chat.
                                </span>
                            )}
                            {tenAM.phase === 'failed' && (
                                <span className="k2-todo-preview-status error">
                                    Couldn&apos;t send it: {tenAM.error} You can copy it instead.
                                </span>
                            )}
                        </div>
                    </div>
                )}

                <ul className="k2-todo-items">{_.map(items.slice(0, doneStart), renderItem)}</ul>

                <input
                    className="form-control input-sm k2-todo-add"
                    placeholder="Add a task…"
                    aria-label="Add a task"
                    onKeyDown={event => {
                        if (
                            event.key !== 'Enter' ||
                            event.nativeEvent.isComposing ||
                            !event.target.value.trim()
                        ) {
                            return;
                        }
                        Todo.insertItem(lastToDoID, TodoList.escapeHTML(event.target.value), 0);
                        // eslint-disable-next-line no-param-reassign -- Clearing the uncontrolled input after adding its text
                        event.target.value = '';
                    }}
                />

                {doneRows.length > 0 && (
                    <>
                        <h4 className="k2-todo-done-heading">Done</h4>
                        <ul className="k2-todo-items">{doneRows}</ul>
                    </>
                )}

                <div className="k2-todo-footer">
                    {notice ? (
                        <span className="k2-todo-notice">{notice}</span>
                    ) : (
                        <>
                            <span>
                                Enter: new task · Tab / Shift+Tab: indent · ⌥↑ / ⌥↓: move · drag ⋮⋮
                                to reorder · ⌥-click a link to edit it
                            </span>
                            {isCompanionOnline === false && (
                                <span>
                                    {' · '}
                                    <a
                                        href={COMPANION_SETUP_URL}
                                        target="_blank"
                                        rel="noreferrer noopener"
                                    >
                                        Link your AI chats to this list
                                    </a>
                                </span>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

TodoPanel.propTypes = propTypes;
TodoPanel.defaultProps = defaultProps;
TodoPanel.displayName = 'TodoPanel';

export default withOnyx({
    gitHubPriorities: {
        key: ONYXKEYS.TODO.GITHUB_PRIORITIES,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(TodoPanel);
