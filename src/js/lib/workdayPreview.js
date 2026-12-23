import _ from 'underscore';

function describeIssue(issue) {
    const labels = _.map(issue.labels || [], label => label.name.toLowerCase());
    if (/\[hold/i.test(issue.title) || _.contains(labels, 'on hold')) {
        return {state: 'On hold', next: 'Recheck the hold before starting', actionable: false};
    }
    if (issue.issueHasOwner && !issue.currentUserIsOwner) {
        return {
            state: 'Owned by someone else',
            next: 'Check whether their work is complete',
            actionable: false,
        };
    }
    if (_.contains(labels, 'reviewing')) {
        return {
            state: 'Under review',
            next: 'Check linked PR feedback and review timing',
            actionable: false,
        };
    }
    return {
        state: 'Ready for triage',
        next: 'Inspect the issue and choose the next step',
        actionable: true,
    };
}

function getWorkdayRows(columns) {
    const seen = new Set();
    return _.flatten(
        _.map(columns, column =>
            _.filter(
                _.map(column.issues, issue => ({
                    issue,
                    column: column.name,
                    ...describeIssue(issue),
                })),
                row => {
                    if (seen.has(row.issue.url)) {
                        return false;
                    }
                    seen.add(row.issue.url);
                    return true;
                },
            ),
        ),
    );
}

export default describeIssue;
export {getWorkdayRows};
