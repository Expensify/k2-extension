import {useDroppable} from '@dnd-kit/core';
import React from 'react';
import PropTypes from 'prop-types';

const propTypes = {
    /** A name no other drop zone or draggable uses */
    id: PropTypes.string.isRequired,

    /** What the zone is, for the dashboard to decide what a drop on it does */
    data: PropTypes.shape({
        type: PropTypes.string.isRequired,
        title: PropTypes.string,
    }).isRequired,

    className: PropTypes.string,
    children: PropTypes.node,
};
const defaultProps = {
    className: '',
    children: null,
};

/** A place a card can be dropped on. It is outlined while a card it accepts is over it. */
function DropZone(props) {
    const {setNodeRef, over, active} = useDroppable({id: props.id, data: props.data});
    const activeData = (active && active.data.current) || {};
    const overData = (over && over.data.current) || {};

    // A card over another card of this column counts as over the column
    const isOverZone =
        !!over &&
        (over.id === props.id ||
            (props.data.type === 'column' && overData.column === props.data.title));
    const isTarget =
        isOverZone &&
        activeData.type === 'item' &&
        (props.data.type !== 'column' ||
            (!!activeData.column && activeData.column !== props.data.title));

    return (
        <div ref={setNodeRef} className={`${props.className}${isTarget ? ' k2-drop-target' : ''}`}>
            {props.children}
        </div>
    );
}

DropZone.propTypes = propTypes;
DropZone.defaultProps = defaultProps;
DropZone.displayName = 'DropZone';

export default DropZone;
