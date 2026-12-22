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

export default describeIssue;
