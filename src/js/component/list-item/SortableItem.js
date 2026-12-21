import React from 'react';
import PropTypes from 'prop-types';
import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';

const propTypes = {
    /** The item's wrapper, which is a table row in the review list */
    as: PropTypes.oneOf(['div', 'tr']),

    /** The list the card belongs to. Cards are reordered inside their own list. */
    listId: PropTypes.string.isRequired,

    /** The id of the issue or PR */
    itemId: PropTypes.string.isRequired,

    /** A name for this card when the same item shows more than once in a list */
    instanceKey: PropTypes.string,

    /** The title that follows the pointer while the card is dragged */
    label: PropTypes.string.isRequired,

    /** Saves the new order after a drop on another card of the list */
    onReorder: PropTypes.func.isRequired,

    /** For an issue in a priority column: the title of the column, and the issue */
    column: PropTypes.string,

    // eslint-disable-next-line react/forbid-prop-types -- issues and PRs come in several shapes
    issue: PropTypes.object,

    children: PropTypes.node.isRequired,
};
const defaultProps = {
    as: 'div',
    instanceKey: '',
    column: null,
    issue: null,
};

function SortableItem(props) {
    const {attributes, listeners, setNodeRef, transform, transition, isDragging} = useSortable({
        id: `${props.listId}:${props.instanceKey}:${props.itemId}`,
        data: {
            type: 'item',
            listId: props.listId,
            itemId: props.itemId,
            label: props.label,
            onReorder: props.onReorder,
            column: props.column,
            issue: props.issue,
        },
    });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 2 : 1,
    };

    const Component = props.as;
    return (
        <Component
            ref={setNodeRef}
            className={isDragging ? 'k2-placeholder' : undefined}
            style={style}

            // eslint-disable-next-line react/jsx-props-no-spreading -- Spreading is required for dnd-kit drag-and-drop attributes
            {...(Component === 'div' ? attributes : {})}

            // eslint-disable-next-line react/jsx-props-no-spreading -- Spreading is required for dnd-kit drag-and-drop listeners
            {...listeners}
        >
            {props.children}
        </Component>
    );
}

SortableItem.propTypes = propTypes;
SortableItem.defaultProps = defaultProps;
SortableItem.displayName = 'SortableItem';

export default SortableItem;
