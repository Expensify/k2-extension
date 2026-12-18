import $ from 'jquery';
import Base from './_base';
import ToggleTimestamps from '../../../module/ToggleTimestamps/ToggleTimestamps';
import WorkflowMenu from '../../../module/WorkflowMenu/WorkflowMenu';
import ToggleAutoLoadMore from '../../../module/ToggleAutoLoadMore/ToggleAutoLoadMore';
import * as autoLoadMoreComments from '../../autoLoadMoreComments';
import * as loadMoreUntilAnchor from '../../loadMoreUntilAnchor';
import hideCommentButtons from '../../hideCommentButtons';
import * as commitCheckStatuses from '../../commitCheckStatuses';
import * as prFavicon from '../../prFavicon';

// "Merge pull request" buttons and the merge method dropdowns next to them. GitHub shows them in the merge
// box and in the "Recommended action" row at the top of the conversation. Also the "Confirm merge" and
// "Enable auto-merge" buttons shown after clicking "Merge pull request".
const MERGE_BUTTONS_SELECTOR = [
    'button[data-dd-action-name="pull_requests.merge.open"]',
    'button[data-dd-action-name="pull_requests.merge.open_method"]',
    'button[data-dd-action-name="pull_requests.merge.confirm_merge"]',
    'button[data-dd-action-name="pull_requests.merge.enable_auto_merge"]',
].join(', ');

/**
 * Replaces all `- [ ]` with `- [x]` in textareas with specific names
 */
const replaceChecklistItems = () => {
    // eslint-disable-next-line rulesdir/prefer-underscore-method
    $(
        'textarea[name="issue[body]"], textarea[name="issue_comment[body]"], textarea[name="comment[body]"], textarea[name="pull_request[body]"]',
    ).each((i, el) => {
        const updatedText = $(el)
            .val()
            .replace(/- \[ \]/g, '- [x]');
        $(el).val(updatedText);
    });
};

const renderReplaceChecklistButton = () => {
    if ($('.k2-replace-checklist').length) {
        return;
    }
    const buttonHtml =
        '<button type="button" class="btn-link no-underline text-bold Link--primary k2-replace-checklist almost-transparent">Auto complete checklist</button>';
    $('.discussion-sidebar-item').last().append(buttonHtml);
    $('.k2-replace-checklist').off().on('click', replaceChecklistItems);
};

const refreshSidebar = function () {
    // Add the timestamp toggle wrapper at the bottom of the sidebar if it doesn't exist
    if (!$('.k2toggletimestamps-wrapper').length) {
        const lastSidebarItem = $('.discussion-sidebar-item').last();
        if (lastSidebarItem.length) {
            lastSidebarItem.after(
                '<div class="discussion-sidebar-item js-discussion-sidebar-item k2toggletimestamps-wrapper"></div>',
            );
        } else {
            const sidebar = $(
                '.discussion-sidebar, [role="complementary"], .Layout-sidebar',
            ).first();
            if (sidebar.length) {
                sidebar.append(
                    '<div class="discussion-sidebar-item js-discussion-sidebar-item k2toggletimestamps-wrapper"></div>',
                );
            }
        }
    }

    // Add the auto-load-more toggle wrapper directly after the timestamp wrapper if it doesn't exist
    if (!$('.k2autoloadmore-wrapper').length) {
        const timestampWrapper = $('.k2toggletimestamps-wrapper');
        if (timestampWrapper.length) {
            timestampWrapper.after(
                '<div class="discussion-sidebar-item js-discussion-sidebar-item k2autoloadmore-wrapper"></div>',
            );
        } else {
            const sidebar = $(
                '.discussion-sidebar, [role="complementary"], .Layout-sidebar',
            ).first();
            if (sidebar.length) {
                sidebar.append(
                    '<div class="discussion-sidebar-item js-discussion-sidebar-item k2autoloadmore-wrapper"></div>',
                );
            }
        }
    }

    // Draw each toggle if its wrapper exists and is empty
    const timestampWrapper = $('.k2toggletimestamps-wrapper');
    if (timestampWrapper.length && timestampWrapper.children().length === 0) {
        new ToggleTimestamps().draw();
    }

    const autoLoadMoreWrapper = $('.k2autoloadmore-wrapper');
    if (autoLoadMoreWrapper.length && autoLoadMoreWrapper.children().length === 0) {
        new ToggleAutoLoadMore().draw();
    }
};

const refreshWorkflowMenu = function () {
    if (!window.location.pathname.startsWith('/Expensify/App/pull/')) {
        return;
    }

    const timestampWrapper = $('.k2toggletimestamps-wrapper');
    if (!timestampWrapper.length) {
        return;
    }

    if (!$('.k2workflowmenu-wrapper').length) {
        timestampWrapper.after(
            '<div class="discussion-sidebar-item js-discussion-sidebar-item k2workflowmenu-wrapper"></div>',
        );
    }

    if ($('.k2workflowmenu-wrapper').children().length > 0) {
        return;
    }

    const prUrl = window.location.href.match(/^(.*?\/pull\/\d+)/)[1];
    new WorkflowMenu().draw(prUrl);
};

/**
 * Whether the PR has [HOLD or [WIP in its title
 * @returns {Boolean}
 */
const isPrHeld = function () {
    // GitHub renders the title in a span with a hashed "markdownTitle__" class, or with "markdown-title" in older layouts
    const prTitle = $(
        '[data-component="PH_Title"] [class*="markdownTitle"], h1 [class*="markdownTitle"], [data-component="PH_Title"] .markdown-title, h1 .markdown-title',
    )
        .first()
        .text();

    // The page title also starts with the PR title, so the check still works if GitHub changes its markup again
    const titles = `${prTitle} ${document.title}`.toLowerCase();
    return titles.indexOf('[hold') > -1 || titles.indexOf('[wip') > -1;
};

const refreshHold = function () {
    const isHeld = isPrHeld();
    const isNewMergeUI = $(MERGE_BUTTONS_SELECTOR).length;

    // Classic merge experience
    if (!isNewMergeUI) {
        if (isHeld) {
            $('.branch-action') // Entire PR merge section
                .removeClass('branch-action-state-clean')
                .addClass('branch-action-state-dirty');
            $('.merge-message button') // Merge pull request button
                .removeClass('btn-primary')
                .attr('disabled', 'disabled');
            // eslint-disable-next-line rulesdir/prefer-underscore-method
            $('.branch-action-item')
                .last()
                .find('.completeness-indicator') // "Merging status" section above the merge button
                .removeClass('completeness-indicator-success')
                .addClass('completeness-indicator-problem')
                .end()
                .find('.status-heading') // Header for the "merging status" section
                .text('This pull request has a hold on it and cannot be merged')
                .end()
                .find('.status-meta') // Body text for the "merging status" section
                .html('Remove the HOLD or WIP label from the title of the PR to make it mergeable')
                .end()
                .find('.octicon')
                .removeClass('octicon-check')
                .addClass('octicon-alert');
        }
        return;
    }

    if (isHeld) {
        // "Merging status" section, which says whether the branch has conflicts
        const mergeStatusSection =
            'div[data-testid="mergebox-border-container"] > section[aria-label="Conflicts"]';

        $('div[data-testid="mergebox-border-container"]') // Entire PR merge section
            .removeClass('borderColor-success-emphasis');
        $(MERGE_BUTTONS_SELECTOR)
            .css({
                backgroundColor: 'var(--bgColor-neutral-muted)',
                borderColor: 'var(--bgColor-neutral-muted)',
            })
            .attr('disabled', 'disabled')
            .closest('[data-component="ButtonGroup"]') // Container for each merge button and its dropdown
            .css({borderColor: 'var(--bgColor-neutral-muted)'});
        $('div[data-testid="mergeability-icon-wrapper"] div').css({
            backgroundColor: 'var(--bgColor-neutral-emphasis)',
        }); // Icon on the left side of the merge panel
        $(`${mergeStatusSection} svg`) // Icon for the "merging status" section
            .parent()
            .removeClass('bgColor-success-emphasis')
            .css({backgroundColor: 'var(--bgColor-neutral-emphasis)'});
        $(`${mergeStatusSection} h3`) // Header for the "merging status" section
            .text('This pull request has a hold on it and cannot be merged');
        $(`${mergeStatusSection} p`) // Body text for the "merging status" section
            .html('Remove the HOLD or WIP label from the title of the PR to make it mergeable');
    }
};

/**
 * This class handles what happens on the pull request page
 *
 * @returns {Object}
 */
export default function () {
    const PrPage = new Base();

    /**
     * Add buttons to the page and setup the event handler
     */
    PrPage.urlPath = '^(/[\\w-]+/[\\w-]+/pull/[0-9]+/?(?:/commits)?(?:/files)?)$';

    /**
     * Add buttons to the page and setup the event handler
     */
    PrPage.setup = function () {
        setTimeout(refreshSidebar, 500);
        setTimeout(refreshWorkflowMenu, 700);
        setInterval(refreshWorkflowMenu, 5000);
        setInterval(refreshHold, 1000);
        setInterval(renderReplaceChecklistButton, 2000);

        // Waiting 2 seconds to call this gives the page enough time to load so that there is a better chance that all the comments will be rendered
        setInterval(() => PrPage.renderCopyChecklistButtons('reviewer'), 2000);
        setInterval(() => PrPage.renderTranslationWorkflowButtons(), 2000);

        autoLoadMoreComments.initAutoLoadMoreComments();
        loadMoreUntilAnchor.initLoadMoreUntilAnchor();
        hideCommentButtons();
        commitCheckStatuses.initCommitCheckStatuses();
        prFavicon.initPrFavicon();
    };

    return PrPage;
}
