import React from 'react';
import PropTypes from 'prop-types';

const COLUMNS = [
    {label: 'Pull request'},
    {label: 'Checks', className: 'k2-pr-checks'},
    {label: 'Review status', className: 'k2-pr-status'},
    {label: 'Comments', className: 'k2-pr-count'},
    {label: 'Reviews', className: 'k2-pr-count'},
    {label: 'Updated', className: 'k2-pr-updated'},
    {label: 'Actions', className: 'k2-pr-actions', hideLabel: true},
];
const PULL_REQUEST_COLUMN_COUNT = COLUMNS.length;

function PullRequestTable({label, children}) {
    return (
        <div className="k2-pr-table-scroll" role="region" aria-label={label} tabIndex={0}>
            <table className="k2-pr-table" aria-label={label}>
                <thead>
                    <tr>
                        {COLUMNS.map(column => (
                            <th
                                key={column.label}
                                scope="col"
                                className={column.className}
                                aria-label={column.hideLabel ? column.label : undefined}
                            >
                                {!column.hideLabel && column.label}
                            </th>
                        ))}
                    </tr>
                </thead>
                {children}
            </table>
        </div>
    );
}

PullRequestTable.propTypes = {
    label: PropTypes.string.isRequired,
    children: PropTypes.node.isRequired,
};
PullRequestTable.displayName = 'PullRequestTable';

export {PULL_REQUEST_COLUMN_COUNT};
export default PullRequestTable;
