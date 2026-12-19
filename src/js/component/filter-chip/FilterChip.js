import React from 'react';
import PropTypes from 'prop-types';

const propTypes = {
    /** The text shown on the chip */
    label: PropTypes.string.isRequired,

    /** Whether the filter is turned on */
    isOn: PropTypes.bool,

    /** Callback when the user toggles the filter */
    onToggle: PropTypes.func.isRequired,
};
const defaultProps = {
    isOn: false,
};

function FilterChip(props) {
    return (
        <button
            type="button"
            className="k2-chip"
            aria-pressed={props.isOn ? 'true' : 'false'}
            onClick={props.onToggle}
        >
            {props.label}
        </button>
    );
}

FilterChip.propTypes = propTypes;
FilterChip.defaultProps = defaultProps;
FilterChip.displayName = 'FilterChip';

export default FilterChip;
