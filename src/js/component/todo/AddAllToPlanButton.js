import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';

const propTypes = {
    /** The GitHub issues and PRs of a dashboard section, top to bottom */
    entries: PropTypes.arrayOf(
        PropTypes.shape({
            /** The GitHub issue or PR to add */
            url: PropTypes.string.isRequired,

            /** Its title */
            title: PropTypes.string.isRequired,

            /** The issues a PR addresses, so it can go under one of them */
            issueURLs: PropTypes.arrayOf(PropTypes.string),
        }),
    ).isRequired,

    /** The items of the to-do list */
    items: PropTypes.arrayOf(PropTypes.object),

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,
    }),
};
const defaultProps = {
    items: [],
    preferences: {},
};

function AddAllToPlanButton(props) {
    if (props.preferences.showTodo === false || !props.entries.length) {
        return null;
    }
    const isAllInPlan = _.every(props.entries, entry =>
        TodoList.findItemWithLink(props.items, entry.url),
    );
    return (
        <button
            type="button"
            className="btn btn-sm k2-open-all"
            disabled={isAllInPlan}
            title={
                isAllInPlan
                    ? 'All of these are already on your to-do list'
                    : 'Add all of these to your to-do list, in this order'
            }
            onClick={() => Todo.addAllToPlan(props.entries)}
        >
            Add all to plan
        </button>
    );
}

AddAllToPlanButton.propTypes = propTypes;
AddAllToPlanButton.defaultProps = defaultProps;
AddAllToPlanButton.displayName = 'AddAllToPlanButton';

export default withOnyx({
    items: {
        key: ONYXKEYS.TODO.ITEMS,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(AddAllToPlanButton);
