import React from 'react';
import {Label} from '@primer/react';
import {
    CheckIcon,
    DotFillIcon,
    GitPullRequestDraftIcon,
    GitPullRequestIcon,
    QuestionIcon,
    SkipIcon,
    XIcon,
} from '@primer/octicons-react';
import moment from 'moment';
import PropTypes from 'prop-types';
import isPullRequestOnHold from '../../lib/isPullRequestOnHold';
import pullRequestPropTypes from '../../lib/pullRequestPropTypes';
import WorkflowDispatchMenu from './WorkflowDispatchMenu';

const REVIEW_BADGE_VARIANTS = {
    Approved: 'success',
    'Changes Requested': 'danger',
    'Merge Conflicts': 'danger',
    'Needs Review': 'attention',
};

const CHECK_RESULTS = {
    success: {icon: CheckIcon, label: 'Checks passing'},
    failure: {icon: XIcon, label: 'Checks failing'},
    pending: {icon: DotFillIcon, label: 'Checks pending'},
    skipped: {icon: SkipIcon, label: 'Checks skipped'},
    unknown: {icon: QuestionIcon, label: 'Check status unknown'},
};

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

    /** Whether the PR renders cells for a pull request table */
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
    const isHeld = isPullRequestOnHold(pr.title);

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

    const checkState = Object.hasOwn(CHECK_RESULTS, checkConclusion) ? checkConclusion : 'unknown';
    const {icon: CheckResultIcon, label: checkLabel} = CHECK_RESULTS[checkState];

    const isReviewed = pr.isReviewRequested === false;
    const reviewClass = isReviewed ? ' reviewed' : '';
    const updatedTime = moment(pr.updatedAt).fromNow();
    const title = (
        <a href={pr.url} className={getClassName()} target="_blank" rel="noreferrer noopener">
            <PullRequestIcon className={`k2-item-icon${pr.isDraft ? ' k2-draft-icon' : ''}`} />
            <span className="k2-item-name">{repoPrefix ? `${repoPrefix} ${pr.title}` : pr.title}</span>
        </a>
    );
    const staleLabel = `No update in ${staleAfterDays} days`;
    const checks = checkConclusion ? (
        <CheckResultIcon
            className={`github-actions-status ${checkState}`}
            aria-label={checkLabel}
            title={checkLabel}
        />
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
        let status = mergeability;
        let variant = REVIEW_BADGE_VARIANTS[mergeability] || 'default';
        if (isHeld) {
            status = 'On hold';
            variant = 'attention';
        } else if (isOverdue) {
            status = staleLabel;
            variant = 'danger';
        }

        return (
            <>
                <td className={`k2-pr-title${reviewClass}`}>{title}</td>
                <td className="k2-pr-status-cell">
                    <Label variant={variant}>{status}</Label>
                </td>
                <td className="k2-pr-checks">{checks || '—'}</td>
                <td className="k2-pr-count">{pr.comments.totalCount}</td>
                <td className="k2-pr-count">{pr.reviews.totalCount}</td>
                <td>
                    <time dateTime={pr.updatedAt}>{updatedTime}</time>
                </td>
                <td>
                    <WorkflowDispatchMenu prUrl={pr.url} variant="table" canRunWorkflows={isAppPR} />
                </td>
            </>
        );
    }

    return (
        <div className={`panel-item k2-pr${reviewClass}`}>
            {workflow && <span className="k2-item-actions">{workflow}</span>}
            {title}
            <div className="panel-item-meta">
                {isOverdue && <Label variant="danger">{staleLabel}</Label>}
                {isHeld && <Label variant="attention">On hold</Label>}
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
