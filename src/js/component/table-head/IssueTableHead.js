import React from 'react';
import PropTypes from 'prop-types';

const propTypes = {
    /** Whether the rows end with the avatars of the assignees */
    showAttendees: PropTypes.bool,
};
const defaultProps = {
    showAttendees: false,
};

/** The column names of a list of issues. Only the table view shows it. */
function IssueTableHead(props) {
    return (
        <div className="k2-table-head" aria-hidden="true">
            <span>Issue</span>
            <span>Status</span>
            <span>Bounty</span>
            <span>Payment</span>
            <span>Type</span>
            <span>Owner</span>
            {props.showAttendees && <span>Assigned</span>}
        </div>
    );
}

IssueTableHead.propTypes = propTypes;
IssueTableHead.defaultProps = defaultProps;
IssueTableHead.displayName = 'IssueTableHead';

export default IssueTableHead;
