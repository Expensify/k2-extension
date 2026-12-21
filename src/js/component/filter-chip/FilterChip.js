import React from 'react';
import PropTypes from 'prop-types';
import {Button} from '@primer/react';
import {XIcon} from '@primer/octicons-react';

const propTypes = {
    /** The text shown on the chip */
    label: PropTypes.string.isRequired,

    /** Callback when the user toggles the filter */
    onToggle: PropTypes.func.isRequired,
};
function FilterChip(props) {
    return (
        <Button
            size="small"
            className="k2-chip"
            aria-label={`Remove ${props.label} filter`}
            trailingVisual={XIcon}
            onClick={props.onToggle}
        >
            {props.label}
        </Button>
    );
}

FilterChip.propTypes = propTypes;
FilterChip.displayName = 'FilterChip';

export default FilterChip;
