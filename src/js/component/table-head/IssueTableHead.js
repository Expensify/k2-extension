import React from 'react';

/** The column names of a list of issues. Only the table view shows it. */
function IssueTableHead() {
    return (
        <div className="k2-table-head" aria-hidden="true">
            <span>Issue</span>
            <span>Status</span>
            <span>Bounty</span>
            <span>Payment</span>
            <span>Type</span>
            <span>Owner</span>
        </div>
    );
}

IssueTableHead.displayName = 'IssueTableHead';

export default IssueTableHead;
