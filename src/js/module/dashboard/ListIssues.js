import React, {useState} from 'react';
import PropTypes from 'prop-types';

// import Filters from './Filters';
import ListIssuesAssigned from './ListIssuesAssigned';
import ListPRsAssigned from './ListPRsAssigned';
import ListPRsReviewing from './ListPRsReviewing';

// import ListIssuesEngineering from './ListIssuesEngineering';
import Toolbar from './Toolbar';
import ListIssuesHotPicks from './ListIssuesHotPicks';

const propTypes = {
    /** The number of milliseconds to refresh the list of issues */
    pollInterval: PropTypes.number.isRequired,
};

function ListIssues(props) {
    // No Priority shares the filters of the assigned issues but is shown in the side column
    const [noPrioritySlot, setNoPrioritySlot] = useState(null);

    return (
        <div className="issueList">
            <Toolbar />

            <ListPRsReviewing pollInterval={props.pollInterval * 2.5} />

            <div className="k2-layout">
                <div className="k2-main">
                    <ListIssuesAssigned
                        pollInterval={props.pollInterval}
                        noPrioritySlot={noPrioritySlot}
                    />
                </div>

                <div className="k2-side">
                    <ListPRsAssigned pollInterval={props.pollInterval * 2.5} />

                    <ListIssuesHotPicks pollInterval={props.pollInterval * 2.5} />

                    <div ref={setNoPrioritySlot} />
                </div>
            </div>

            {/* Hide these for now while we focus on NewDot */}
            {/* <Filters />

            <ListIssuesEngineering pollInterval={props.pollInterval * 2.5} /> */}
        </div>
    );
}

ListIssues.propTypes = propTypes;

export default ListIssues;
