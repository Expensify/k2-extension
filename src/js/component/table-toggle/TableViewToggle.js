import React from 'react';
import {Button} from '@primer/react';
import {AppsIcon, TableIcon} from '@primer/octicons-react';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

const propTypes = {
    /** The name the choice is saved under */
    tableKey: PropTypes.string.isRequired,
};

function TableViewToggle(props) {
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    const isTable = !!((preferences || {}).tableViews || {})[props.tableKey];

    return (
        <Button
            size="small"
            leadingVisual={isTable ? AppsIcon : TableIcon}
            onClick={event => {
                event.stopPropagation();
                Preferences.setTableView(props.tableKey, !isTable);
            }}
        >
            {isTable ? 'Show as grid' : 'Show as table'}
        </Button>
    );
}

TableViewToggle.propTypes = propTypes;
TableViewToggle.displayName = 'TableViewToggle';

export default TableViewToggle;
