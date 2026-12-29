import _ from 'underscore';

const issueURL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+$/i;

function fixedIssues(body) {
    return [
        ...new Set(
            Array.from(
                (body || '')
                    .replace(/<!--[\s\S]*?-->/g, '')
                    .matchAll(
                        /^\s*\$\s*(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/\d+)\b/gim,
                    ),
                match => match[1],
            ),
        ),
    ];
}

function assessPull(pr, issues, roles, checksUnavailable = false) {
    const body = pr.body.replace(/<!--[\s\S]*?-->/g, '');
    const section = name =>
        _.get(
            body.match(
                new RegExp(
                    `^#{1,6} +(?:${name}) *\\r?\\n([\\s\\S]*?)(?=^#{1,6} |(?![\\s\\S]))`,
                    'im',
                ),
            ),
            1,
        ) || '';
    const steps = _.filter(
        section('Tests|Manual tests|Testing').split('\n'),
        line =>
            line.trim() &&
            !/^\s*[-*]\s*\[[ x]\]/i.test(line) &&
            !/^\s*(?:N\/A|None|TODO|TBD)\s*$/i.test(line),
    )
        .join(' ')
        .trim();
    const screenshots = body.match(/^#{1,6} +Screenshots[^\n]*\n([\s\S]*)/im);
    const visual =
        !!screenshots &&
        /https:\/\/(?:github\.com\/user-attachments\/|(?:private-)?user-images\.githubusercontent\.com\/)/i.test(
            screenshots[1],
        );
    const links = new Map(
        _.map(pr.closingIssuesReferences.nodes, issue => [issue.url.toLowerCase(), issue]),
    );
    for (const url of fixedIssues(body)) {
        if (!links.has(url.toLowerCase())) {
            links.set(url.toLowerCase(), issues.get(url.toLowerCase()) || {url, state: 'UNKNOWN'});
        }
    }
    const linked = [...links.values()];
    const requests = _.filter(
        _.map(pr.reviewRequests.nodes, r => r.requestedReviewer),
        Boolean,
    );
    const isInternal = r =>
        r.slug === 'engineering' || roles.engineering.has((r.login || '').toLowerCase());
    const isContributor = r =>
        ['contributor-plus', 'backend-contributors'].includes(r.slug) ||
        roles.contributors.has((r.login || '').toLowerCase());
    const requested = _.filter(
        _.map(requests, r => r.login || r.slug),
        Boolean,
    );
    const external = _.map(_.filter(requests, isContributor), r => r.login || r.slug);
    const approved = _.filter(
        pr.latestReviews.nodes,
        r => r.state === 'APPROVED' && _.get(r, ['commit', 'oid']) === pr.headRefOid,
    );
    const internalApproval = _.some(approved, r => isInternal(r.author || {}));
    const contributorApproval = _.some(approved, r => isContributor(r.author || {}));
    const qaRecord = _.find(
        [...pr.comments.nodes, ...pr.latestReviews.nodes],
        r =>
            isContributor(r.author || {}) &&
            /reviewer checklist/i.test(r.body) &&
            /\[x\]/i.test(r.body) &&
            !/\[ \]/.test(r.body),
    );
    const app = pr.repository.name.toLowerCase() === 'app';
    const ci = _.get(pr, ['commits', 'nodes', 0, 'commit', 'statusCheckRollup', 'state']);
    const actions = [];
    const add = (action, reason) => actions.push({action, reason});
    const held =
        /\[hold\b/i.test(pr.title) || _.some(pr.labels.nodes, l => /^(?:on )?hold$/i.test(l.name));
    if (held) {
        add('On hold', 'Recheck when the hold clears.');
    }
    if (
        linked.length &&
        _.every(linked, i => i.state === 'CLOSED') &&
        !pr.closingIssuesReferences.pageInfo.hasNextPage
    ) {
        add(
            'Reconcile closed issues',
            'Check whether this PR still delivers anything before proposing closure.',
        );
    }
    if (pr.isDraft) {
        add('Finish draft', 'Check remaining author work before marking ready.');
    }
    if (!linked.length) {
        add('Identify the issue', 'Confirm which issue this PR fixes or whether it stands alone.');
    }
    if (
        pr.reviewDecision === 'CHANGES_REQUESTED' ||
        _.some(pr.reviewThreads.nodes, t => !t.isResolved)
    ) {
        add('Address review feedback', 'Inspect the outstanding review and discussion.');
    }
    if (pr.mergeable === 'CONFLICTING' || ['ERROR', 'FAILURE'].includes(ci)) {
        add('Fix checks or conflicts', 'Inspect the merge conflict or failing check.');
    }
    const contributorAssignees = _.filter(_.get(pr, ['assignees', 'nodes'], []), isContributor);
    const tester = _.find(contributorAssignees, person =>
        _.some(pr.comments.nodes, comment => {
            const mention = new RegExp(
                `@${person.login}(?![a-z0-9-])[, :]+(?:please |can you |could you )(?:retest|test|verify|QA)\\b`,
                'i',
            );
            return mention.test(comment.body);
        }),
    );
    if (tester && !qaRecord && !contributorApproval) {
        add(
            'Check delegated QA',
            `@${tester.login} was asked to test. Check for their result before starting duplicate QA.`,
        );
    }
    if (external.length && !contributorApproval) {
        add(
            'Waiting on contributor review',
            `${external.join(', ')} has a review request. Confirm who owns manual QA if evidence is missing.`,
        );
    }
    if (!steps) {
        add('Fill in test steps', 'Record the scenario, expected result, and how it was verified.');
    }
    if (app && !visual && !(qaRecord && contributorApproval)) {
        add(
            'Collect App QA evidence',
            'Retest the affected UI and attach screenshots or recordings, or confirm the delegated tester and checklist.',
        );
    }
    if (checksUnavailable) {
        add('CI unavailable to K2', 'Open the checks on GitHub to verify this commit.');
    } else if (ci !== 'SUCCESS') {
        add(
            'Verify CI',
            ci ? `Latest check state: ${ci}` : 'No check result recorded for the head commit.',
        );
    }
    if (
        pr.reviewThreads.pageInfo.hasNextPage ||
        pr.reviewRequests.pageInfo.hasNextPage ||
        _.some(linked, i => i.state === 'UNKNOWN')
    ) {
        add(
            'Inspect incomplete evidence',
            'Some linked issue or review metadata needs verification.',
        );
    }
    if (!internalApproval && !_.some(requests, isInternal)) {
        if (requested.length && !external.length) {
            add(
                'Verify reviewer role',
                `Review requested from ${requested.join(', ')}. Internal status is unverified.`,
            );
        } else if (!external.length || contributorApproval) {
            add(
                contributorApproval ? 'Hand off to internal review' : 'Prepare for review',
                app
                    ? 'Review the diff, test steps and visual evidence before requesting an internal reviewer.'
                    : 'Review the diff and verify focused automated tests cover the changed behavior. Add manual verification where needed.',
            );
        }
    }
    if (!actions.length) {
        add(
            internalApproval ? 'Internal approval recorded' : 'Waiting for internal review',
            internalApproval
                ? 'An internal engineer approved the current head.'
                : 'An internal review is requested and the initial readiness checks passed.',
        );
    }
    return {
        pr,
        linked: _.filter(linked, i => issueURL.test(i.url)),
        requested,
        actions: held ? actions.slice(0, 1) : actions,
        qaRecord: qaRecord && qaRecord.url,
    };
}

export {assessPull, fixedIssues};
