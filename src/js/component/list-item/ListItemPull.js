import React from 'react';
import {Label} from '@primer/react';
import {GitPullRequestDraftIcon, GitPullRequestIcon} from '@primer/octicons-react';
import moment from 'moment';
import PropTypes from 'prop-types';
import pullRequestPropTypes from '../../lib/pullRequestPropTypes';
import WorkflowDispatchMenu from './WorkflowDispatchMenu';

const propTypes = {
    /** Data about the pull request being displayed. The `data` and `pr` props are the same and can come from multiple
     * sources. The new refactored code users `pr` because it's more semantically correct, but old data uses `data`.
     * Once all the refactoring is done to move all this data to Onyx, then `data` can be removed. */
    data: pullRequestPropTypes,

    /** Data about the pull request being displayed */
    pr: pullRequestPropTypes,

    /** The separately cached check result for this PR */
    check: PropTypes.shape({
        headRefOid: PropTypes.string.isRequired,
        conclusion: PropTypes.string.isRequired,
    }),

    /** Whether the repo tag also shows the number of the PR */
    shouldShowNumber: PropTypes.bool,

    /** Whether the PR renders cells for the review table */
    isTableRow: PropTypes.bool,
};
const defaultProps = {
    data: null,
    pr: null,
    check: null,
    shouldShowNumber: false,
    isTableRow: false,
};

function ListItemPull(props) {
    const pr = props.pr || props.data;
    const {check} = props;
    const checkConclusion =
        check && check.headRefOid === pr.headRefOid ? check.conclusion : pr.checkConclusion;
    const numberTag = props.shouldShowNumber && pr.number ? ` #${pr.number}` : '';
    const repoPrefix = pr.repository ? `[${pr.repository.name}${numberTag}]` : '';
    const isAppPR = pr.url.indexOf('https://github.com/Expensify/App/pull/') === 0;
    const PullRequestIcon = pr.isDraft ? GitPullRequestDraftIcon : GitPullRequestIcon;

    if (!pr.id) {
        return null;
    }
    const staleAfterDays = 7;
    const isOverdue = moment(pr.updatedAt).isBefore(
        moment().subtract(staleAfterDays, 'days'),
        'day',
    );
    const isHeld = pr.title.indexOf('[HOLD') > -1 || pr.title.indexOf('[WIP') > -1;

    function getClassName() {
        let className = 'issue';

        if (isOverdue) {
            className += ' overdue';
        }

        if (isHeld) {
            className += ' hold';
        }

        return className;
    }

    let mergeability = 'Done reviewing';

    switch (pr.mergeable) {
        case 'MERGEABLE':
            mergeability = 'Approved';
            break;
        case 'CONFLICTING':
            mergeability = 'Merge Conflicts';
            break;
        case 'UNKNOWN':
            mergeability = 'Mergeability Unknown';
            break;
        default:
            break;
    }

    switch (pr.reviewDecision) {
        case 'CHANGES_REQUESTED':
            mergeability = 'Changes Requested';
            break;
        case 'REVIEW_REQUIRED':
            mergeability = 'Needs Review';
            break;
        default:
            break;
    }

    if (pr.isDraft) {
        mergeability = 'Draft';
    }

    let checksText = `Checks: ${checkConclusion}`;
    if (checkConclusion === 'success') {
        checksText = 'Checks passing';
    } else if (checkConclusion === 'failure') {
        checksText = 'Checks failing';
    }

    const isReviewed = pr.isReviewRequested === false;
    const reviewClass = isReviewed ? ' reviewed' : '';
    const updatedTime = moment(pr.updatedAt).fromNow();
    const title = (
        <a href={pr.url} className={getClassName()} target="_blank" rel="noreferrer noopener">
            <PullRequestIcon className={`k2-item-icon${pr.isDraft ? ' k2-draft-icon' : ''}`} />
            <span className="k2-item-name">{repoPrefix ? `${repoPrefix} ${pr.title}` : pr.title}</span>
        </a>
    );
    const flags = (
        <>
            {isOverdue && <Label variant="danger">{`No update in ${staleAfterDays} days`}</Label>}
            {isHeld && <Label variant="attention">On hold</Label>}
        </>
    );
    const checks = checkConclusion ? (
        <span className={`k2-status github-actions-status ${checkConclusion}`}>{checksText}</span>
    ) : null;
    const review = (
        <span
            className={`k2-status mergeable-state ${pr.reviewDecision} ${pr.mergeable}${pr.isDraft ? ' DRAFT' : ''}`}
        >
            {mergeability}
        </span>
    );
    const workflow = isAppPR ? <WorkflowDispatchMenu prUrl={pr.url} /> : null;

    if (props.isTableRow) {
        return (
            <>
                <td className={`k2-pr-title${reviewClass}`}>
                    {title}
                    {(isOverdue || isHeld) && <div className="k2-pr-flags">{flags}</div>}
                </td>
                <td>{checks || '—'}</td>
                <td>{review}</td>
                <td className="k2-pr-count">{pr.comments.totalCount}</td>
                <td className="k2-pr-count">{pr.reviews.totalCount}</td>
                <td>
                    <time dateTime={pr.updatedAt}>{updatedTime}</time>
                </td>
                <td>{workflow}</td>
            </>
        );
    }

    return (
        <div className={`panel-item k2-pr${reviewClass}`}>
            {workflow && <span className="k2-item-actions">{workflow}</span>}
            {title}
            <div className="panel-item-meta">
                {flags}
                {checks}
                {review}
                <span className="comments">Comments: {pr.comments.totalCount}</span>
                <span className="comments">Reviews: {pr.reviews.totalCount}</span>
                <span className="age">Updated: {updatedTime}</span>
            </div>
        </div>
    );
}

ListItemPull.propTypes = propTypes;
ListItemPull.defaultProps = defaultProps;
ListItemPull.displayName = 'ListItemPull';

export default ListItemPull;
