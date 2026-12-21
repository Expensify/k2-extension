import React from 'react';
import {Button} from '@primer/react';
import {TableIcon} from '@primer/octicons-react';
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
        <Button
            size="small"
            className="k2-table-toggle"
            leadingVisual={TableIcon}
            aria-pressed={isTable}
            aria-label={label}
            title={label}
            onClick={event => {
                event.stopPropagation();
                Preferences.setTableView(props.tableKey, !isTable);
            }}
        >
            Table
        </Button>
    );
}

TableViewToggle.propTypes = propTypes;
TableViewToggle.displayName = 'TableViewToggle';

export default TableViewToggle;
