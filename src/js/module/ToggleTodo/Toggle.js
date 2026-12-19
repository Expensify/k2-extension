import React from 'react';
import PropTypes from 'prop-types';
import {withOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

const propTypes = {
    /** The preferences of the current user */
    preferences: PropTypes.shape({
        /** Whether the to-do list is shown */
        showTodo: PropTypes.bool,
    }),
};
const defaultProps = {
    preferences: {},
};

function Toggle(props) {
    const isShown = props.preferences.showTodo !== false;
    return (
        <button
            type="button"
            className="k2-chip k2-show-todo"
            aria-pressed={isShown ? 'true' : 'false'}
            onClick={() => Preferences.setShowTodo(!isShown)}
        >
            {isShown ? 'To do list: On' : 'To do list: Off'}
        </button>
    );
}

Toggle.propTypes = propTypes;
Toggle.defaultProps = defaultProps;
Toggle.displayName = 'ToggleTodo';

export default withOnyx({
    preferences: {
        key: ONYXKEYS.PREFERENCES,
    },
})(Toggle);
