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
            className="k2-minimize k2-table-toggle"
            aria-pressed={isTable ? 'true' : 'false'}
            aria-label={label}
            title={label}
            onClick={event => {
                event.stopPropagation();
                Preferences.setTableView(props.tableKey, !isTable);
            }}
        >
            <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
            >
                <path d="M2.5 2.5h11v11h-11zM2.5 6.5h11M2.5 10h11M6.5 6.5v7" />
            </svg>
        </button>
    );
}

TableViewToggle.propTypes = propTypes;
TableViewToggle.displayName = 'TableViewToggle';

export default TableViewToggle;
