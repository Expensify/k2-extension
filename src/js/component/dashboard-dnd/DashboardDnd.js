import {
    DndContext,
    DragOverlay,
    pointerWithin,
    rectIntersection,
    PointerSensor,
    useSensor,
    useSensors,
} from '@dnd-kit/core';
import React, {useState} from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as TodoList from '../../lib/todo/todoList';
import * as Issues from '../../lib/actions/Issues';
import * as Todo from '../../lib/actions/Todo';

const propTypes = {
    children: PropTypes.node.isRequired,
};

/**
 * A panel is dragged by its header, and only by the header of the group it directly belongs to, so
 * the controls in a header keep working. A card is dragged from anywhere on it.
 */
class DashboardPointerSensor extends PointerSensor {}
DashboardPointerSensor.activators = [
    {
        eventName: 'onPointerDown',
        handler: event => {
            const {target, isPrimary, button} = event.nativeEvent;
            if (!isPrimary || button !== 0) {
                return false;
            }
            if (!event.currentTarget.hasAttribute('data-k2-sortable')) {
                return true;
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
 * Whether what is being dragged may be dropped on a container
 *
 * @param {Object} active the data of what is dragged
 * @param {Object} target the data of the container
 * @returns {Boolean}
 */
function canDrop(active, target) {
    if (active.type === 'panel') {
        return target.type === 'panel' && target.groupKey === active.groupKey;
    }
    if (target.type === 'todo') {
        return true;
    }
    if (target.type === 'item') {
        return target.listId === active.listId || !!(active.column && target.column);
    }
    return target.type === 'column' && !!active.column && target.title !== active.column;
}

/**
 * Panels and cards differ a lot in size, so the target is what the pointer is over rather than
 * the nearest center. A card wins over the list around it.
 *
 * @param {Object} args
 * @returns {Object[]}
 */
function detectCollision(args) {
    const active = args.active.data.current || {};
    const droppableContainers = _.filter(args.droppableContainers, container =>
        canDrop(active, container.data.current || {}),
    );
    const hits = pointerWithin({...args, droppableContainers});
    if (hits.length) {
        const typeOf = hit => (hit.data.droppableContainer.data.current || {}).type;
        const best =
            _.find(hits, hit => typeOf(hit) === 'item') ||
            _.find(hits, hit => typeOf(hit) === 'todo') ||
            hits[0];
        return [best];
    }

    // Between two cards of its own list, or between two panels, the nearest one still counts
    return rectIntersection({
        ...args,
        droppableContainers: _.filter(droppableContainers, container => {
            const target = container.data.current || {};
            return target.type === 'panel' || target.listId === active.listId;
        }),
    });
}

function DashboardDnd(props) {
    const [activeLabel, setActiveLabel] = useState(null);
    const [isOverPlanned, setIsOverPlanned] = useState(false);
    const [todoItems] = useOnyx(ONYXKEYS.TODO.ITEMS);

    function isInPlan(active) {
        return !!active.entry && !!TodoList.findItemWithLink(todoItems || [], active.entry.url);
    }

    function onDragOver(event) {
        const target = (event.over && event.over.data.current) || {};
        setIsOverPlanned(target.type === 'todo' && isInPlan(event.active.data.current || {}));
    }
    const sensors = useSensors(
        useSensor(DashboardPointerSensor, {activationConstraint: {distance: 6}}),
    );

    function onDragEnd(event) {
        setActiveLabel(null);
        setIsOverPlanned(false);
        if (!event.over) {
            return;
        }
        const active = event.active.data.current || {};
        const target = event.over.data.current || {};
        if (active.type === 'panel') {
            if (event.active.id !== event.over.id) {
                active.onDrop(active.panelId, target.panelId);
            }
            return;
        }
        if (target.type === 'todo') {
            if (!isInPlan(active)) {
                Todo.addAllToPlan([active.entry]);
            }
            return;
        }
        if (target.type === 'item' && target.listId === active.listId) {
            if (active.itemId !== target.itemId) {
                active.onReorder(active.itemId, target.itemId);
            }
            return;
        }
        const column = target.type === 'column' ? target.title : target.column;
        if (active.column && column && column !== active.column) {
            Issues.setPriority(active.issue, column);
        }
    }

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={detectCollision}
            onDragStart={event => setActiveLabel((event.active.data.current || {}).label)}
            onDragOver={onDragOver}
            onDragEnd={onDragEnd}
            onDragCancel={() => {
                setActiveLabel(null);
                setIsOverPlanned(false);
            }}
        >
            {props.children}

            {/* What is dragged stays in its list as the placeholder of where it will land */}
            <DragOverlay>
                {activeLabel ? (
                    <span className={`k2-panel-overlay${isOverPlanned ? ' k2-in-plan' : ''}`}>
                        {isOverPlanned ? '\u2713 Already in plan' : activeLabel}
                    </span>
                ) : null}
            </DragOverlay>
        </DndContext>
    );
}

DashboardDnd.propTypes = propTypes;
DashboardDnd.displayName = 'DashboardDnd';

export default DashboardDnd;
