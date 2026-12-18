import React from 'react';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

const propTypes = {
    /** The name the choice is saved under */
    tableKey: PropTypes.string.isRequired,

    /** What the button switches, for its label */
    text: PropTypes.string.isRequired,
};

function TableViewToggle(props) {
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    const isTable = !!((preferences || {}).tableViews || {})[props.tableKey];
    const label = `Show ${props.text} as ${isTable ? 'cards' : 'a table'}`;

    return (
        <button
            type="button"
            className="btn btn-sm k2-open-all k2-text-toggle k2-table-toggle"
            aria-pressed={isTable ? 'true' : 'false'}
            aria-label={label}
            title={label}
            onClick={event => {
                event.stopPropagation();
                Preferences.setTableView(props.tableKey, !isTable);
            }}
        >
            Table
        </button>
    );
}

TableViewToggle.propTypes = propTypes;
TableViewToggle.displayName = 'TableViewToggle';

export default TableViewToggle;
