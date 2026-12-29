import _ from 'underscore';

function substantive(comment) {
    return (
        comment.author &&
        comment.author.kind !== 'Bot' &&
        !/^(?:expensify(bug)?bot|github-actions)(?:\[bot\])?$/i.test(comment.author.login) &&
        comment.bodyText.trim() &&
        !/whoops! this issue is .*overdue/i.test(comment.bodyText)
    );
}

function buildRow(issue, local, login, now = new Date()) {
    const comments = _.filter(issue.comments.nodes, substantive).reverse();
    const recent = comments[0];
    const mine = _.find(comments, c => c.author.login.toLowerCase() === login.toLowerCase());
    const today = date => new Date(date).toDateString() === now.toDateString();
    const updatedToday = !!mine && today(mine.createdAt);
    const prs = _.sortBy(issue.closedByPullRequestsReferences.nodes, 'updatedAt').reverse();
    const pr = _.find(prs, row => row.state === 'OPEN') || prs[0];
    const run = local.run;
    const held =
        /\[hold/i.test(issue.title) ||
        _.some(issue.labels.nodes, l => /^(?:on )?hold$/i.test(l.name));
    const cutoff = mine && Date.parse(mine.createdAt);
    const changes = mine
        ? [
              ..._.map(
                  _.filter(comments, c => Date.parse(c.createdAt) > cutoff),
                  c => ({label: `Comment by @${c.author.login}`, url: c.url}),
              ),
              ..._.map(
                  _.filter(prs, item => Date.parse(item.updatedAt) > cutoff),
                  item => ({label: 'PR updated', url: item.url}),
              ),
          ]
        : [];
    let draft;
    let basis;
    if (local.handoff) {
        const owner = /^@[\w-]+$/.test(local.handoff.owner)
            ? local.handoff.owner
            : 'the handoff owner';
        draft = `The follow-up is with ${owner}. My next step is to check back${local.handoff.follow_up ? ` on ${local.handoff.follow_up}` : ' for their findings'} and pick up any action they need from me.`;
        basis = 'Parked in Workday';
    } else if (held) {
        draft =
            'This issue is on hold. My next step is to confirm the dependency has cleared before resuming work.';
        basis = 'On hold';
    } else if (
        run &&
        run.status === 'complete' &&
        run.draft &&
        run.revision === issue.updatedAt &&
        today(run.at) &&
        !_.some(prs, row => Date.parse(row.updatedAt) > Date.parse(run.at))
    ) {
        draft = run.draft;
        basis = 'Workday investigation';
    } else if (pr && (!recent || Date.parse(pr.updatedAt) >= Date.parse(recent.createdAt))) {
        if (pr.state === 'MERGED') {
            draft = `The linked change merged: ${pr.url}. My next step is to confirm deployment and check whether the original issue is resolved.`;
        } else if (pr.state !== 'OPEN') {
            draft = `The linked PR closed without merging: ${pr.url}. My next step is to identify a replacement fix or confirm the issue still needs one.`;
        } else if (pr.isDraft) {
            draft = `The linked PR is still a draft: ${pr.url}. My next step is to check with its author on what remains before review.`;
        } else if (pr.reviewDecision === 'CHANGES_REQUESTED') {
            draft = `Changes were requested on ${pr.url}. My next step is to check which review items still need an author response.`;
        } else if (pr.reviewDecision === 'APPROVED') {
            draft = `The linked PR is approved and open: ${pr.url}. My next step is to check its required checks and remaining merge blockers.`;
        } else {
            draft = `The linked PR is open: ${pr.url}. My next step is to check outstanding review requests and follow up with the reviewer if due.`;
        }
        basis = 'Linked PR';
    } else if (recent) {
        const text = recent.bodyText;
        let step = 'identify the outstanding action in that update and confirm who owns it';
        if (/\b(?:retest|reproduce|repro|verify the fix)\b/i.test(text)) {
            step = 'check the reported test scenario and record the build and observed result';
        } else if (/\b(?:rolled out|deployed|shipped)\b/i.test(text)) {
            step = 'verify the rollout against the originally reported behavior';
        } else if (/\b(?:review|feedback|thoughts)\b/i.test(text)) {
            step =
                'check whether the requested feedback has landed and follow up on the open decision';
        } else if (/\b(?:blocked|waiting|on hold)\b/i.test(text)) {
            step = 'check whether the dependency named in that update has cleared';
        }
        draft = `The latest substantive update is ${recent.url}. My next step is to ${step}.`;
        basis = 'Issue discussion';
    } else {
        draft =
            'My next step is to identify the current blocker and owner from the issue description and confirm what can move forward.';
        basis = 'Issue metadata only';
    }
    return {issue, local, comments, mine, changes, updatedToday, prs, draft, basis};
}

export default buildRow;
