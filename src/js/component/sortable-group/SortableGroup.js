import {arrayMove, SortableContext, rectSortingStrategy} from '@dnd-kit/sortable';
import React, {useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';
import SortablePanel from './SortablePanel';

const propTypes = {
    /** The name the order of this group is saved under */
    groupKey: PropTypes.string.isRequired,

    /** The CSS class of the element that holds the panels */
    className: PropTypes.string.isRequired,

    /** The panels in their default order */
    items: PropTypes.arrayOf(
        PropTypes.shape({
            /** A name that stays the same between visits */
            id: PropTypes.string.isRequired,

            /** The panel to render */
            node: PropTypes.node,

            /** The name shown next to the pointer while the panel is dragged */
            label: PropTypes.string.isRequired,

            /** A CSS class for the element that wraps the panel, when the layout needs one */
            className: PropTypes.string,

            /** The name the table view of the panel is saved under, for a panel that has one */
            tableKey: PropTypes.string,

            /** Whether the panel header is prevented from starting a drag */
            isDragDisabled: PropTypes.bool,
        }),
    ).isRequired,
};

function SortableGroup(props) {
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);

    // Shown right after a drop, until the saved order comes back from Onyx
    const [localOrder, setLocalOrder] = useState(null);
    const savedOrder = localOrder || ((preferences || {}).panelOrder || {})[props.groupKey] || [];
    const items = _.sortBy(props.items, (item, index) => {
        const savedIndex = savedOrder.indexOf(item.id);

        // A panel the saved order does not know yet keeps its default place after the known ones
        return savedIndex === -1 ? savedOrder.length + index : savedIndex;
    });
    const ids = _.pluck(items, 'id');
    const tableViews = (preferences || {}).tableViews || {};

    function onDrop(activeId, overId) {
        const newOrder = arrayMove(ids, ids.indexOf(activeId), ids.indexOf(overId));
        setLocalOrder(newOrder);
        Preferences.setPanelOrder(props.groupKey, newOrder);
    }

    return (
        <SortableContext
            items={_.map(ids, id => `panel:${props.groupKey}:${id}`)}
            strategy={rectSortingStrategy}
        >
            <div className={props.className}>
                {_.map(items, item => (
                    <SortablePanel
                        key={item.id}
                        id={item.id}
                        groupKey={props.groupKey}
                        label={item.label}
                        onDrop={onDrop}
                        isDragDisabled={item.isDragDisabled}
                        className={`${item.className || ''}${tableViews[item.tableKey] ? ' k2-table' : ''}`}
                    >
                        {item.node}
                    </SortablePanel>
                ))}
            </div>
        </SortableContext>
    );
}

SortableGroup.propTypes = propTypes;
SortableGroup.displayName = 'SortableGroup';

export default SortableGroup;
