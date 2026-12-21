import React, {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ActionList, ActionMenu, IconButton, VisuallyHidden} from '@primer/react';
import {KebabHorizontalIcon, LinkExternalIcon, ZapIcon} from '@primer/octicons-react';
import PropTypes from 'prop-types';
import _ from 'underscore';
import * as API from '../../lib/api';

const APP_OWNER = 'Expensify';
const APP_REPO = 'App';

const PANEL_GAP = 2;

const REVIEW_CONFIRMATION =
    'Running a workflow confirms you reviewed this pull request and verified it contains no malicious code.';

const OPTIONS = [
    {
        key: 'all-platforms',
        label: 'Ad hoc build: All platforms',
        workflowId: 'testBuild.yml',
        buildInputs: prUrl => ({
            APP_PULL_REQUEST_URL: prUrl,
            REVIEWED_CODE: 'true',
            WEB: 'true',
            IOS: 'true',
            ANDROID: 'true',
            FORCE_NATIVE_BUILD: 'false',
        }),
    },
    {
        key: 'web-only',
        label: 'Ad hoc build: Web only',
        workflowId: 'testBuild.yml',
        buildInputs: prUrl => ({
            APP_PULL_REQUEST_URL: prUrl,
            REVIEWED_CODE: 'true',
            WEB: 'true',
            IOS: 'false',
            ANDROID: 'false',
            FORCE_NATIVE_BUILD: 'false',
        }),
    },
    {
        key: 'native-skip-cache',
        label: 'Ad hoc build: iOS and Android, full rebuild (no cache)',
        workflowId: 'testBuild.yml',
        buildInputs: prUrl => ({
            APP_PULL_REQUEST_URL: prUrl,
            REVIEWED_CODE: 'true',
            WEB: 'false',
            IOS: 'true',
            ANDROID: 'true',
            FORCE_NATIVE_BUILD: 'true',
        }),
    },
    {
        key: 'translations',
        label: 'Generate translations',
        workflowId: 'generateTranslations.yml',
        buildInputs: prUrl => ({
            PULL_REQUEST_URL: prUrl,
            REVIEWED_CODE: 'true',
        }),
    },
];

const propTypes = {
    prUrl: PropTypes.string.isRequired,
    variant: PropTypes.oneOf(['inline', 'sidebar', 'table']),
    canRunWorkflows: PropTypes.bool,
};

const defaultProps = {
    variant: 'inline',
    canRunWorkflows: false,
};

function WorkflowDispatchMenu({prUrl, variant, canRunWorkflows}) {
    const [isOpen, setIsOpen] = useState(false);
    const [isDispatching, setIsDispatching] = useState(false);
    const [result, setResult] = useState(null);
    const [floatingPosition, setFloatingPosition] = useState(null);
    const containerRef = useRef(null);
    const buttonRef = useRef(null);
    const panelRef = useRef(null);
    const resultTimeoutRef = useRef(null);
    const workflowNoticeId = useId();
    const isSidebar = variant === 'sidebar';

    useEffect(() => {
        if (!isOpen) {
            return undefined;
        }
        const handleClickOutside = event => {
            const isInside = _.some(
                [containerRef.current, panelRef.current],
                element => element && element.contains(event.target),
            );
            if (isInside) {
                return;
            }
            setIsOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [isOpen]);

    useLayoutEffect(() => {
        if (!isOpen || isSidebar) {
            setFloatingPosition(null);
            return undefined;
        }
        const buttonRect = buttonRef.current.getBoundingClientRect();
        const panelHeight = panelRef.current.offsetHeight;
        const viewportHeight = document.documentElement.clientHeight;
        const fitsBelow = buttonRect.bottom + PANEL_GAP + panelHeight <= viewportHeight;
        const fitsAbove = buttonRect.top - PANEL_GAP - panelHeight >= 0;
        setFloatingPosition({
            top:
                fitsBelow || !fitsAbove
                    ? buttonRect.bottom + PANEL_GAP
                    : buttonRect.top - PANEL_GAP - panelHeight,
            right: document.documentElement.clientWidth - buttonRect.right,
        });

        const close = () => setIsOpen(false);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        return () => {
            window.removeEventListener('scroll', close, true);
            window.removeEventListener('resize', close);
        };
    }, [isOpen, isSidebar]);

    useEffect(() => () => clearTimeout(resultTimeoutRef.current), []);

    const handleSelect = async option => {
        clearTimeout(resultTimeoutRef.current);
        setIsOpen(false);
        setIsDispatching(true);
        setResult(null);
        try {
            await API.triggerWorkflow(option.workflowId, {
                owner: APP_OWNER,
                repo: APP_REPO,
                inputs: option.buildInputs(prUrl),
            });
            setResult('success');
        } catch (error) {
            console.error(`Failed to trigger ${option.workflowId}:`, error);
            setResult('error');
        } finally {
            setIsDispatching(false);
            resultTimeoutRef.current = setTimeout(() => setResult(null), 3000);
        }
    };

    if (variant === 'table') {
        const status = isDispatching
            ? 'Running workflow…'
            : {success: 'Workflow triggered', error: 'Could not trigger workflow'}[result];

        return (
            <>
                <ActionMenu>
                    <ActionMenu.Anchor>
                        <IconButton
                            icon={KebabHorizontalIcon}
                            size="small"
                            variant="invisible"
                            aria-label="More pull request actions"
                            description={status}
                        />
                    </ActionMenu.Anchor>
                    <ActionMenu.Overlay
                        align="end"
                        width={canRunWorkflows ? 'medium' : 'auto'}
                        displayInViewport
                    >
                        <ActionList>
                            <ActionList.LinkItem
                                href={prUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                <ActionList.LeadingVisual>
                                    <LinkExternalIcon />
                                </ActionList.LeadingVisual>
                                View PR
                            </ActionList.LinkItem>
                            {canRunWorkflows && (
                                <ActionList.Group>
                                    <ActionList.GroupHeading
                                        id={workflowNoticeId}
                                        auxiliaryText={REVIEW_CONFIRMATION}
                                    >
                                        {status || 'Run App workflow'}
                                    </ActionList.GroupHeading>
                                    {_.map(OPTIONS, option => (
                                        <ActionList.Item
                                            key={option.key}
                                            aria-describedby={workflowNoticeId}
                                            disabled={isDispatching}
                                            onSelect={event => {
                                                event.preventDefault();
                                                handleSelect(option);
                                            }}
                                        >
                                            {option.label}
                                        </ActionList.Item>
                                    ))}
                                </ActionList.Group>
                            )}
                        </ActionList>
                    </ActionMenu.Overlay>
                </ActionMenu>
                <VisuallyHidden role="status">{status}</VisuallyHidden>
            </>
        );
    }

    let summaryContent;
    if (isDispatching) {
        summaryContent = <span className="k2-workflow-menu-loader" />;
    } else if (result === 'success') {
        summaryContent = isSidebar ? '✓ Workflow triggered' : '✓';
    } else if (result === 'error') {
        summaryContent = isSidebar ? '✗ Failed to trigger' : '✗';
    } else {
        summaryContent = isSidebar ? 'Run App workflow ▾' : <ZapIcon />;
    }

    const containerClassName = _.compact([
        'k2-workflow-menu',
        isSidebar && 'k2-workflow-menu--sidebar',
    ]).join(' ');

    const buttonClassName = _.compact([
        isSidebar ? 'btn btn-sm k2-workflow-menu-button-block' : 'k2-workflow-menu-button',
        result === 'success' && 'k2-translation-success',
        result === 'error' && 'k2-translation-failed',
    ]).join(' ');

    const Container = isSidebar ? 'div' : 'span';

    const panel = (
        <ul
            ref={panelRef}
            className={
                isSidebar
                    ? 'k2-workflow-menu-panel'
                    : 'k2-workflow-menu-panel k2-workflow-menu-panel--floating'
            }
            style={isSidebar ? undefined : floatingPosition || {visibility: 'hidden'}}
        >
            <li className="k2-workflow-menu-note">{REVIEW_CONFIRMATION}</li>
            {_.map(OPTIONS, option => (
                <li key={option.key}>
                    <button
                        type="button"
                        className="k2-workflow-menu-item"
                        onClick={event => {
                            event.preventDefault();
                            event.stopPropagation();
                            handleSelect(option);
                        }}
                    >
                        {option.label}
                    </button>
                </li>
            ))}
        </ul>
    );

    return (
        <Container className={containerClassName} ref={containerRef}>
            <button
                ref={buttonRef}
                type="button"
                className={buttonClassName}
                disabled={isDispatching}
                aria-label={isSidebar ? undefined : 'Run App workflow'}
                aria-expanded={isOpen}
                onClick={event => {
                    event.preventDefault();
                    event.stopPropagation();
                    setIsOpen(open => !open);
                }}
                title={REVIEW_CONFIRMATION}
            >
                {summaryContent}
            </button>
            {isOpen && (isSidebar ? panel : createPortal(panel, document.body))}
        </Container>
    );
}

WorkflowDispatchMenu.propTypes = propTypes;
WorkflowDispatchMenu.defaultProps = defaultProps;
WorkflowDispatchMenu.displayName = 'WorkflowDispatchMenu';

export default WorkflowDispatchMenu;
