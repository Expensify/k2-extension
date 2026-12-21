import React from 'react';
import PropTypes from 'prop-types';
import {Spinner} from '@primer/react';

function BoardState({children, loading}) {
    return (
        <div className="k2-board-state" role="status">
            {loading && <Spinner size="small" srText={null} />}
            {children}
        </div>
    );
}

BoardState.propTypes = {
    children: PropTypes.node.isRequired,
    loading: PropTypes.bool,
};
BoardState.defaultProps = {loading: false};
BoardState.displayName = 'BoardState';

export default BoardState;
