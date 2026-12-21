import React from 'react';
import {Label} from '@primer/react';
import {AlertIcon, IssueOpenedIcon} from '@primer/octicons-react';
import _ from 'underscore';
import IssuePropTypes from './IssuePropTypes';
import * as IssueTags from '../../lib/issueTags';
import IssueTag from './IssueTag';

const propTypes = {
    /** Information about the issue that is being displayed */
    issue: IssuePropTypes.isRequired,
};

class ListItemIssue extends React.Component {
    getClassName() {
        let className = 'issue';

        // See if it's under review
        if (this.isUnderReview) {
            className += ' reviewing';
        }

        if (this.isOverdue) {
            className += ' overdue';
        }

        if (this.issueHasOwner && !this.isCurrentUserOwner) {
            className += ' nonowner';
        }

        return (
            className +
            this.isPlanning +
            this.isWaitingOnCustomer +
            this.isHeld +
            this.isChallengeSent +
            this.isHelpWanted +
            this.isContributorAssigned
        );
    }

    parseIssue() {
        this.isExternal = _.some(this.props.issue.labels, {name: 'External'});
        this.isImprovement = _.some(this.props.issue.labels, {name: 'Improvement'});
        this.isTask = _.some(this.props.issue.labels, {name: 'Task'});
        this.isFeature = _.some(this.props.issue.labels, {name: 'NewFeature'});
        this.isHourly = _.findWhere(this.props.issue.labels, {name: 'Hourly'}) ? (
            <Label className="k2-priority-label" variant="danger" title="Hourly">
                H
            </Label>
        ) : null;
        this.isDaily = _.findWhere(this.props.issue.labels, {name: 'Daily'}) ? (
            <Label className="k2-priority-label" variant="severe" title="Daily">
                D
            </Label>
        ) : null;
        this.isWeekly = _.findWhere(this.props.issue.labels, {name: 'Weekly'}) ? (
            <Label className="k2-priority-label" variant="success" title="Weekly">
                W
            </Label>
        ) : null;
        this.isMonthly = _.findWhere(this.props.issue.labels, {name: 'Monthly'}) ? (
            <Label className="k2-priority-label" variant="done" title="Monthly">
                M
            </Label>
        ) : null;
        this.isNewhire = _.findWhere(this.props.issue.labels, {name: 'FirstPick'}) ? (
            <Label variant="accent" title="First Pick">
                FP
            </Label>
        ) : (
            ''
        );
        this.isWaitingForCustomer = _.findWhere(this.props.issue.labels, {
            name: 'Waiting for customer',
        }) ? (
            <Label>Waiting</Label>
        ) : (
            ''
        );
        this.isWhatsNext = _.findWhere(this.props.issue.labels, {name: 'WhatsNext'}) ? (
            <Label variant="done" title="WhatsNext">
                WN
            </Label>
        ) : null;
        this.isPlanning = _.findWhere(this.props.issue.labels, {name: 'Planning'})
            ? ' planning'
            : '';
        this.isOverdue = _.find(
            this.props.issue.labels,
            label => label.name.toLowerCase() === 'overdue',
        );
        this.isWaitingOnCustomer = _.findWhere(this.props.issue.labels, {
            name: 'Waiting for customer',
        })
            ? ' waiting-for-customer'
            : '';
        this.isHeld = this.props.issue.title.toLowerCase().indexOf('[hold') > -1 ? ' hold' : '';
        this.isChallengeSent = _.findWhere(this.props.issue.labels, {
            name: 'Take Home Challenge Sent',
        })
            ? ' challenge-sent'
            : '';
        this.isHelpWanted = _.some(this.props.issue.labels, {name: 'Help Wanted'})
            ? ' help-wanted'
            : '';
        this.isContributorAssigned =
            this.isExternal && !this.isHelpWanted ? ' contributor-assigned' : '';
        this.isUnderReview = _.find(
            this.props.issue.labels,
            label => label.name.toLowerCase() === 'reviewing',
        );
        this.issueHasOwner = this.props.issue.issueHasOwner;
        this.isCurrentUserOwner = this.props.issue.currentUserIsOwner;
    }

    render() {
        this.parseIssue();
        const {displayTitle, statuses, cells, tags} = IssueTags.getIssueTags(this.props.issue);
        return (
            <div className="panel-item">
                <a
                    href={this.props.issue.url}
                    className={this.getClassName()}
                    title={this.props.issue.title}
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    {this.isOverdue ? (
                        <AlertIcon className="k2-item-icon k2-issue-warning" aria-label="Overdue" />
                    ) : (
                        <IssueOpenedIcon className="k2-item-icon" />
                    )}
                    <span className="k2-item-name">
                        {this.isHourly}
                        {this.isDaily}
                        {this.isWeekly}
                        {this.isMonthly}
                        {this.isWhatsNext}
                        {this.isNewhire}
                        {this.isWaitingForCustomer}
                        {displayTitle}
                    </span>
                </a>

                {statuses.length + tags.length > 0 && (
                    <div className="k2-issue-tags">
                        <span className="k2-cell k2-cell-status">
                            {_.map(statuses, status => (
                                <IssueTag
                                    key={status.text}
                                    text={status.text}
                                    className={`k2-status ${status.className}`}
                                />
                            ))}
                        </span>
                        {_.map(cells, cell => (
                            <span className={`k2-cell k2-cell-${cell.key}`} key={cell.key}>
                                {_.map(cell.tags, tag => (
                                    <IssueTag key={tag} text={tag} className="k2-tag" />
                                ))}
                            </span>
                        ))}
                    </div>
                )}
            </div>
        );
    }
}

ListItemIssue.propTypes = propTypes;

export default ListItemIssue;
