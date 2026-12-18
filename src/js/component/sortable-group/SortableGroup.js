import {arrayMove, SortableContext, rectSortingStrategy, useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import React, {useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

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
        }),
    ).isRequired,
};

function SortablePanel(props) {
    const {listeners, setNodeRef, transform, transition, isDragging} = useSortable({
        id: `panel:${props.groupKey}:${props.id}`,
        data: {
            type: 'panel',
            groupKey: props.groupKey,
            panelId: props.id,
            label: props.label,
            onDrop: props.onDrop,
        },
    });

    return (
        <div
            ref={setNodeRef}
            data-k2-sortable
            className={`k2-sortable-panel ${props.className}${isDragging ? ' k2-placeholder' : ''}`}
            // Translate only: panels differ in size and the default transform would stretch them
            style={{transform: CSS.Translate.toString(transform), transition}}

            // eslint-disable-next-line react/jsx-props-no-spreading -- Spreading is required for dnd-kit drag-and-drop listeners
            {...listeners}
        >
            {props.children}
        </div>
    );
}

SortablePanel.propTypes = {
    id: PropTypes.string.isRequired,
    groupKey: PropTypes.string.isRequired,
    label: PropTypes.string.isRequired,
    onDrop: PropTypes.func.isRequired,
    className: PropTypes.string,
    children: PropTypes.node,
};
SortablePanel.defaultProps = {
    className: '',
    children: null,
};
SortablePanel.displayName = 'SortablePanel';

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
