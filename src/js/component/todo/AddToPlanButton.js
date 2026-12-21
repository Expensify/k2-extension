import React from 'react';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Todo from '../../lib/actions/Todo';
import * as TodoList from '../../lib/todo/todoList';

const propTypes = {
    /** The GitHub issue or PR to add */
    url: PropTypes.string.isRequired,

    /** Its title */
    title: PropTypes.string.isRequired,

    /** The issues a PR addresses, so it can go under one of them */
    issueURLs: PropTypes.arrayOf(PropTypes.string),

    /** The items of the to-do list */
    items: PropTypes.arrayOf(PropTypes.object),

    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,
    }),
};
const defaultProps = {
    issueURLs: [],
    items: [],
    preferences: {},
};

function AddToPlanButton(props) {
    if (props.preferences.showTodo === false) {
        return null;
    }
    const isInPlan = !!TodoList.findItemWithLink(props.items, props.url);
    return (
        <button
            type="button"
            className={`btn-link k2-add-to-plan${isInPlan ? ' in-plan' : ''}`}
            disabled={isInPlan}
            title={isInPlan ? 'Already on your to-do list' : 'Add to your to-do list'}
            // The issue lists can be dragged, so a press on this button shouldn't start a drag
            onPointerDown={event => event.stopPropagation()}
            onClick={() =>
                Todo.addAllToPlan([
                    {url: props.url, title: props.title, issueURLs: props.issueURLs},
                ])
            }
        >
            {isInPlan ? '✓ In plan' : '+ Add to plan'}
        </button>
    );
}

AddToPlanButton.propTypes = propTypes;
AddToPlanButton.defaultProps = defaultProps;
AddToPlanButton.displayName = 'AddToPlanButton';

export default withOnyx({
    items: {
        key: ONYXKEYS.TODO.ITEMS,
    },
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(AddToPlanButton);
