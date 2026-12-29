import _ from 'underscore';
import moment from 'moment';

function substantive(comment) {
    return (
        comment.author &&
        comment.author.kind !== 'Bot' &&
        !/^(?:expensify(bug)?bot|melvinbot|github-actions)(?:\[bot\])?$/i.test(
            comment.author.login,
        ) &&
        comment.bodyText.trim() &&
        !/whoops! this issue is .*overdue/i.test(comment.bodyText)
    );
}

// Interpret a relative commitment on the author's calendar before wording today's draft.
function scheduledPeriod(when, createdAt, now) {
    const start = moment(createdAt).startOf('day');
    const current = moment(now).startOf('day');
    if (/week$/.test(when)) {
        start.startOf('isoWeek').add(when === 'next week' ? 1 : 0, 'weeks');
        const weeks = start.diff(current.clone().startOf('isoWeek'), 'weeks');
        if (weeks === 0 || weeks === 1) {
            return {label: weeks === 0 ? 'this week' : 'next week', past: false};
        }
        return {label: `the week of ${start.format('MMM D, YYYY')}`, past: weeks < 0};
    }
    start.add(when === 'tomorrow' ? 1 : 0, 'days');
    const days = start.diff(current, 'days');
    return {
        label: {0: 'today', 1: 'tomorrow'}[days] || `on ${start.format('MMM D, YYYY')}`,
        past: days < 0,
    };
}

function ownerUpdate(issue, comment, login, now) {
    if (!comment || comment.author.login.toLowerCase() !== login.toLowerCase()) {
        return '';
    }
    const text = comment.bodyText
        .trim()
        .replace(/’/g, "'")
        .replace(/[.!]+$/, '');
    const plan =
        /^(?:i(?:'ll| will| plan to|'m planning to)|will|planning to) (get to this|pick this up|work on this|look into this|investigate this|review this|retest this)(?: (?:later|sometime))? (this week|next week|tomorrow|today)$/i.exec(
            text,
        );
    if (plan) {
        let action = plan[1].toLowerCase();
        if (/^(?:get to this|pick this up|work on this)$/.test(action)) {
            const alert = /^\[dependabot\]\s+([\w.-]+)\s+-\s+([@\w./-]+)$/i.exec(issue.title);
            action = alert
                ? `review the ${alert[2]} Dependabot alerts in ${alert[1]}`
                : 'pick this up';
        }
        const period = scheduledPeriod(plan[2].toLowerCase(), comment.createdAt, now);
        return `${period.past ? 'I had planned' : 'I’m planning'} to ${action} ${period.label}.`;
    }
    if (/^(?:i(?:'m| am) )?(?:still )?(?:investigating|looking into)(?: this| it)?$/i.test(text)) {
        return moment(comment.createdAt).isSame(now, 'day')
            ? 'I’m investigating this.'
            : 'I’ve started investigating this.';
    }
    // Carry a short, explicit first-person next action forward. Do not recycle dates,
    // questions, links, identifiers or potentially private free-form text into a draft.
    const next =
        /^(?:i(?:'ll| will| plan to)|will) (retest|review|verify|test|investigate|update|fix|check|finish|rerun) ((?:the |this |that |my )?[a-z][a-z -]{1,70})$/i.exec(
            text,
        );
    if (
        next &&
        !/\b(?:today|tomorrow|yesterday|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday|after|before|unless|if|when|once)\b/i.test(
            next[2],
        )
    ) {
        return `I’m planning to ${next[1].toLowerCase()} ${next[2]}.`;
    }
    return '';
}

function pullRequestUpdate(pr, login) {
    const mine = pr.author && pr.author.login.toLowerCase() === login.toLowerCase();
    if (pr.state === 'MERGED') {
        return `${mine ? 'My PR' : 'The linked PR'} has merged: ${pr.url}`;
    }
    if (pr.state !== 'OPEN') {
        return `The linked PR closed without merging: ${pr.url}`;
    }
    if (pr.isDraft) {
        return mine
            ? `I have a draft PR up for this: ${pr.url}`
            : `The linked PR is still a draft: ${pr.url}`;
    }
    if (pr.reviewDecision === 'CHANGES_REQUESTED') {
        return mine
            ? `I have review feedback to address on my PR: ${pr.url}`
            : `Changes were requested on the linked PR: ${pr.url}`;
    }
    if (pr.reviewDecision === 'APPROVED') {
        return `${mine ? 'My PR' : 'The linked PR'} is approved and still open: ${pr.url}`;
    }
    if (pr.reviewDecision === 'REVIEW_REQUIRED') {
        return `${mine ? 'My PR' : 'The linked PR'} is waiting for review: ${pr.url}`;
    }
    return `${mine ? 'I have a PR open for this' : 'There’s an open PR for this'}: ${pr.url}`;
}

// For older investigations without a shareable draft, use the recommended action
// to select public-facing wording. Keep raw report text and local guidance private.
function proposedUpdate(issue, recent, run, login) {
    const ownComment = recent && recent.author.login.toLowerCase() === login.toLowerCase();
    const note = recent ? recent.bodyText : '';
    const next =
        run &&
        run.status === 'complete' &&
        (!recent || Date.parse(run.at) >= Date.parse(recent.createdAt))
            ? run.next_step || ''
            : '';
    if (
        ownComment &&
        /not (?:quite )?ready to be worked on/i.test(note) &&
        /prerequisite/i.test(next)
    ) {
        return 'I’m keeping this on hold until the prerequisite work lands.';
    }
    if (/post[- ]deploy|dated observation|after deployment/i.test(next)) {
        return 'I still need to verify what happened after deployment before I can close this.';
    }
    if (/dry.run/i.test(next)) {
        return 'The next step is a dry run. I’ll review its results before deciding whether to apply the change.';
    }
    if (/cohort/i.test(next) && /pilot|beta|enroll/i.test(next)) {
        return 'I still need the eligible cohort before moving the pilot forward.';
    }
    if (ownComment && /(?:getting|have things) ready for review/i.test(note)) {
        return 'I’ve been preparing this for review.';
    }
    if (/^\[bugbot\]/i.test(issue.title) && /(?:trace|inspect|verify|check|confirm)/i.test(next)) {
        if (/retry|retries/i.test(next)) {
            return 'I’ll check the retry path to see whether the failed operation was recovered.';
        }
        if (/latest|recurr|same .*failure/i.test(next)) {
            return 'I’ll compare the latest warning with the previous occurrence to see whether they have the same cause.';
        }
    }
    if (
        recent &&
        /\b(?:retest|reproduce|repro)\b/i.test(note) &&
        !/\b(?:already|passed|resolved|verified|cannot reproduce)\b/i.test(note)
    ) {
        return 'I’ll check the reported scenario and record the build and result here.';
    }
    return '';
}

function buildRow(issue, local, login, now = new Date()) {
    const comments = _.filter(issue.comments.nodes, substantive).reverse();
    const recent = _.find(
        comments,
        c => !/^(?:any updates?\??|bump[.!]?|thanks[.!]?|thank you[.!]?)$/i.test(c.bodyText.trim()),
    );
    const mine = _.find(comments, c => c.author.login.toLowerCase() === login.toLowerCase());
    const today = date => new Date(date).toDateString() === now.toDateString();
    const updatedToday = !!mine && today(mine.createdAt);
    const referenced = _.compact(
        _.pluck(issue.timelineItems ? issue.timelineItems.nodes : [], 'source'),
    );
    const prs = _.sortBy(
        _.uniq(
            [
                ...issue.closedByPullRequestsReferences.nodes,
                ..._.filter(
                    referenced,
                    item =>
                        item.url &&
                        item.state === 'OPEN' &&
                        item.author &&
                        item.author.login.toLowerCase() === login.toLowerCase(),
                ),
            ],
            false,
            item => item.url,
        ),
        'updatedAt',
    ).reverse();
    const pr = _.find(prs, row => row.state === 'OPEN') || prs[0];
    const ownerPlan = ownerUpdate(issue, recent, login, now);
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
        draft = `I’m waiting for ${owner}’s follow-up.`;
        if (
            local.handoff.follow_up &&
            local.handoff.follow_up >= moment(now).format('YYYY-MM-DD')
        ) {
            draft += ` I’ll check back on ${local.handoff.follow_up}.`;
        }
        basis = 'Parked in Workday';
    } else if (held) {
        draft = 'This is still on hold.';
        basis = 'On hold';
    } else if (ownerPlan && (!pr || Date.parse(pr.updatedAt) <= Date.parse(recent.createdAt))) {
        draft = ownerPlan;
        if (pr && pr.state === 'OPEN') {
            draft += ` ${pullRequestUpdate(pr, login)}`;
        }
        basis = 'Your issue update';
    } else if (
        pr &&
        (pr.state === 'OPEN' || !recent || Date.parse(pr.updatedAt) >= Date.parse(recent.createdAt))
    ) {
        draft = pullRequestUpdate(pr, login);
        basis = 'Linked PR';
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
    } else {
        draft = proposedUpdate(issue, recent, run, login);
        basis = draft ? 'Proposed next step' : 'Add your current status';
    }
    return {issue, local, comments, mine, changes, updatedToday, prs, draft, basis};
}

export default buildRow;
