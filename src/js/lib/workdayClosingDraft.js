import _ from 'underscore';

const githubEvidence =
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues\/\d+(?:#issuecomment-\d+)?|pull\/\d+|commit\/[\da-f]{7,40})$/i;

// Use the current GitHub checklist to describe checked work without claiming the whole project shipped.
function checkedLinks(body, heading) {
    const section = _.find(
        body.split(/^##\s+/m),
        text => text.split('\n')[0].trim().toLowerCase() === heading,
    );
    if (!section) {
        return [];
    }
    const items = _.compact(
        _.map(section.split('\n').slice(1), line => /^\s*[-*]\s+\[([ x])\]\s+(.+)$/i.exec(line)),
    );
    if (!items.length || !_.every(items, item => item[1].toLowerCase() === 'x')) {
        return [];
    }
    const matches = _.compact(
        _.map(items, item =>
            item[2].match(/https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+/i),
        ),
    );
    return _.pluck(matches, 0);
}

export default function buildClosingDraft(decision, issue) {
    const body = issue.body || '';
    const evidence = _.filter(
        decision.evidence_links,
        url => githubEvidence.test(url) && url !== issue.url,
    );
    const implementation = checkedLinks(body, 'implementation issues');
    const followup = checkedLinks(body, 'follow-up issues');
    const merged = _.filter(
        (issue.closedByPullRequestsReferences || {}).nodes,
        pr => pr.state === 'MERGED',
    );
    const reason = decision.closure.reason;
    let text = '';
    if (decision.closure.comment) {
        text = decision.closure.comment;
    } else if (reason === 'NOT_PLANNED' && decision.closure.removed) {
        text = `Closing “${issue.title}” as obsolete. The notification this migration covered was removed, so there is no longer a template to update.`;
    } else if (implementation.length) {
        text = `Closing this tracker for the implementation work. The implementation checklist is complete (${implementation.length} linked).`;
        if (followup.length) {
            text += ` The follow-up checklist is also complete (${followup.join(', ')}).`;
        }
        const tasks = [];
        if (/^\s*- \[ \] .*regression tests/im.test(body)) {
            tasks.push('regression tests');
        }
        if (/^\s*- \[ \] .*project wrap-up/im.test(body)) {
            tasks.push('project wrap-up');
        }
        if (tasks.length) {
            text += ` The tracker still lists ${tasks.join(' and ')} as outstanding.`;
        }
    } else if (merged.length && reason === 'COMPLETED') {
        text = `Closing “${issue.title}” following the merged change: ${merged[0].title} (${merged[0].url}).`;
    }
    if (text) {
        const links = _.filter(
            _.uniq([..._.pluck(merged, 'url'), ...implementation.slice(0, 1), ...evidence]),
            url => !text.includes(url),
        );
        if (links.length) {
            text += `\n\nRelated work:\n${_.map(links.slice(0, 5), url => `- ${url}`).join('\n')}`;
        }
    }
    return {body: text, reason};
}
