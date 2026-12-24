import React from 'react';
import PropTypes from 'prop-types';
import {useOnyx} from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';

// import Filters from './Filters';
import ListIssuesAssigned from './ListIssuesAssigned';
import ListPRsAssigned from './ListPRsAssigned';
import ListPRsReviewing from './ListPRsReviewing';

// import ListIssuesEngineering from './ListIssuesEngineering';
import Toolbar from './Toolbar';
import ListIssuesHotPicks from './ListIssuesHotPicks';
import SortableGroup from '../../component/sortable-group/SortableGroup';
import DashboardDnd from '../../component/dashboard-dnd/DashboardDnd';
import DropZone from '../../component/dashboard-dnd/DropZone';
import Todo from './Todo';

const propTypes = {
    /** The number of milliseconds to refresh the list of issues */
    pollInterval: PropTypes.number.isRequired,
};

function ListIssues(props) {
    const [preferences] = useOnyx(ONYXKEYS.PREFERENCES);
    // Stacked unless the user chose the side column
    const isStacked = (preferences || {}).isLayoutStacked !== false;
    const shouldScrollColumns = !!(preferences || {}).shouldScrollColumns;
    const showCardLabels = (preferences || {}).showCardLabels !== false;
    const theme = (preferences || {}).theme;

    return (
        <div
            className={`issueList${isStacked ? ' k2-stacked' : ''}${shouldScrollColumns ? ' k2-scroll-columns' : ''}${showCardLabels ? '' : ' k2-hide-labels'}${theme ? ` k2-theme-${theme}` : ''}`}
        >
            <Toolbar />

            <DashboardDnd>
                <SortableGroup
                    groupKey="sections"
                    className="k2-sections"
                    items={[
                        {
                            id: 'todo',
                            label: 'To do',
                            node: (
                                <DropZone id="todo" data={{type: 'todo'}} className="k2-todo-drop">
                                    <Todo />
                                </DropZone>
                            ),
                        },
                        {
                            id: 'review',
                            label: 'Review these PRs today',
                            node: <ListPRsReviewing pollInterval={props.pollInterval * 2.5} />,
                        },
                        {
                            id: 'board',
                            label: 'Assigned issues',
                            node: (
                                <ListIssuesAssigned
                                    pollInterval={props.pollInterval}
                                    sidePanels={[
                                        {
                                            id: 'prs-assigned',
                                            label: 'Your Pull Requests',
                                            tableKey: 'prs-assigned',
                                            node: (
                                                <ListPRsAssigned
                                                    pollInterval={props.pollInterval * 2.5}
                                                />
                                            ),
                                        },
                                        {
                                            id: 'hot-picks',
                                            label: 'Hot Picks',
                                            tableKey: 'hot-picks',
                                            node: (
                                                <ListIssuesHotPicks
                                                    pollInterval={props.pollInterval * 2.5}
                                                />
                                            ),
                                        },
                                    ]}
                                />
                            ),
                        },
                    ]}
                />
            </DashboardDnd>

            {/* Hide these for now while we focus on NewDot */}
            {/* <Filters />

            <ListIssuesEngineering pollInterval={props.pollInterval * 2.5} /> */}
        </div>
    );
}

ListIssues.propTypes = propTypes;

export default ListIssues;
