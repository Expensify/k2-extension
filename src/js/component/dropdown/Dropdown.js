import React from 'react';
import PropTypes from 'prop-types';
import {ActionList, ActionMenu, CounterLabel} from '@primer/react';
import {FilterIcon} from '@primer/octicons-react';

const propTypes = {
    /** The text of the button that opens the menu */
    label: PropTypes.string.isRequired,

    /** The number of filters that hide items */
    hiddenCount: PropTypes.number.isRequired,

    /** What the menu holds */
    children: PropTypes.node.isRequired,
};

function Dropdown(props) {
    return (
        <ActionMenu>
            <ActionMenu.Button size="small" leadingVisual={FilterIcon}>
                {props.label}
                {props.hiddenCount > 0 && (
                    <CounterLabel aria-label={`${props.hiddenCount} filters hiding items`}>
                        {props.hiddenCount}
                    </CounterLabel>
                )}
            </ActionMenu.Button>
            <ActionMenu.Overlay align="end" displayInViewport>
                <ActionList selectionVariant="multiple">{props.children}</ActionList>
            </ActionMenu.Overlay>
        </ActionMenu>
    );
}

Dropdown.propTypes = propTypes;
Dropdown.displayName = 'Dropdown';

export default Dropdown;
