import {
    DndContext,
    DragOverlay,
    pointerWithin,
    rectIntersection,
    PointerSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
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

/**
 * A panel is dragged by its own header. Groups are nested, so a header only starts a drag in the
 * group it directly belongs to, and the controls inside a header keep working as controls.
 */
class HeaderPointerSensor extends PointerSensor {}
HeaderPointerSensor.activators = [
    {
        eventName: 'onPointerDown',
        handler: event => {
            const {target, isPrimary, button} = event.nativeEvent;
            if (!isPrimary || button !== 0) {
                return false;
            }
            const header = target.closest('.panel-title');
            if (!header || target.closest('button, input, a, label, .k2-menu-panel')) {
                return false;
            }
            return header.closest('[data-k2-sortable]') === event.currentTarget;
        },
    },
];

/**
 * Panels differ a lot in height, so the distance between centers would keep a tall panel on its own
 * place. The panel under the pointer is the target instead.
 *
 * @param {Object} args
 * @returns {Object[]}
 */
function detectCollision(args) {
    const underPointer = pointerWithin(args);
    return underPointer.length ? underPointer : rectIntersection(args);
}

function SortablePanel(props) {
    const {listeners, setNodeRef, transform, transition, isDragging} = useSortable({id: props.id});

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
    const [activeId, setActiveId] = useState(null);
    const sensors = useSensors(
        useSensor(HeaderPointerSensor, {activationConstraint: {distance: 8}}),
    );

    const savedOrder = localOrder || ((preferences || {}).panelOrder || {})[props.groupKey] || [];
    const items = _.sortBy(props.items, (item, index) => {
        const savedIndex = savedOrder.indexOf(item.id);

        // A panel the saved order does not know yet keeps its default place after the known ones
        return savedIndex === -1 ? savedOrder.length + index : savedIndex;
    });
    const ids = _.pluck(items, 'id');
    const tableViews = (preferences || {}).tableViews || {};

    function onDragEnd(event) {
        const {active, over} = event;
        setActiveId(null);
        if (!over || active.id === over.id) {
            return;
        }
        const newOrder = arrayMove(ids, ids.indexOf(active.id), ids.indexOf(over.id));
        setLocalOrder(newOrder);
        Preferences.setPanelOrder(props.groupKey, newOrder);
    }

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={detectCollision}
            onDragStart={event => setActiveId(event.active.id)}
            onDragEnd={onDragEnd}
            onDragCancel={() => setActiveId(null)}
        >
            <SortableContext items={ids} strategy={rectSortingStrategy}>
                <div className={props.className}>
                    {_.map(items, item => (
                        <SortablePanel
                            key={item.id}
                            id={item.id}
                            className={`${item.className || ''}${tableViews[item.tableKey] ? ' k2-table' : ''}`}
                        >
                            {item.node}
                        </SortablePanel>
                    ))}
                </div>
            </SortableContext>
            {/* The panel itself stays in the list as the placeholder of where it will land */}
            <DragOverlay>
                {activeId ? (
                    <span className="k2-panel-overlay">
                        {(_.findWhere(items, {id: activeId}) || {}).label}
                    </span>
                ) : null}
            </DragOverlay>
        </DndContext>
    );
}

SortableGroup.propTypes = propTypes;
SortableGroup.displayName = 'SortableGroup';

export default SortableGroup;
