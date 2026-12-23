import {useSortable} from '@dnd-kit/sortable';
import {CSS} from '@dnd-kit/utilities';
import React from 'react';
import PropTypes from 'prop-types';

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

export default SortablePanel;
