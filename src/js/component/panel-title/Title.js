import React from 'react';
import {Button, Checkbox, CounterLabel, IconButton} from '@primer/react';
import {ChevronDownIcon, ChevronRightIcon, GrabberIcon} from '@primer/octicons-react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

const propTypes = {
    /** The text to display */
    text: PropTypes.string.isRequired,

    /** Number of panel issues */
    count: PropTypes.number,

    /** Callback to open all items in new tabs */
    onOpenAll: PropTypes.func,

    /** Checkboxes to show next to the title */
    checkboxes: PropTypes.arrayOf(
        PropTypes.shape({
            /** The id and the name of the input */
            id: PropTypes.string.isRequired,

            /** The text to show next to the input */
            label: PropTypes.string.isRequired,

            /** Whether the checkbox is checked */
            isChecked: PropTypes.bool,

            /** Callback when the user toggles the checkbox */
            onChange: PropTypes.func.isRequired,
        }),
    ),

    /** The heading element to render the text in */
    headingTag: PropTypes.oneOf(['h2', 'h3']),

    /** A CSS class to add to the title row */
    className: PropTypes.string,

    /** Controls shown between the text and the Open All button */
    children: PropTypes.node,

    /** The name the collapsed state of the panel is saved under. Leave it out for a panel that cannot be collapsed. */
    collapseKey: PropTypes.string,

    /** Whether the title and count act as the collapse button */
    collapseFromHeading: PropTypes.bool,
};

const defaultProps = {
    count: null,
    onOpenAll: null,
    checkboxes: [],
    headingTag: 'h3',
    className: '',
    children: null,
    collapseKey: null,
    collapseFromHeading: false,
};

class Title extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            showOpenAllButtons: Preferences.getShowOpenAllButtons(),
            isCollapsed: Preferences.isPanelCollapsed(props.collapseKey),
        };
        this.onyxConnection = null;
    }

    componentDidMount() {
        this.onyxConnection = ReactNativeOnyx.connect({
            key: ONYXKEYS.PREFERENCES,
            callback: () => {
                this.setState({
                    showOpenAllButtons: Preferences.getShowOpenAllButtons(),
                    isCollapsed: Preferences.isPanelCollapsed(this.props.collapseKey),
                });
            },
        });
    }

    componentWillUnmount() {
        if (!this.onyxConnection) {
            return;
        }
        ReactNativeOnyx.disconnect(this.onyxConnection);
    }

    toggleCollapsed() {
        const {collapseKey} = this.props;
        const isCollapsed = !Preferences.isPanelCollapsed(collapseKey);
        Preferences.setPanelCollapsed(collapseKey, isCollapsed);
        this.setState({isCollapsed});
    }

    render() {
        const {text, count, onOpenAll, checkboxes, className, children, collapseKey} = this.props;
        const isCollapsed = !!collapseKey && this.state.isCollapsed;
        const hasHeadingToggle = !!collapseKey && this.props.collapseFromHeading;
        const collapseLabel = `${isCollapsed ? 'Expand' : 'Collapse'} ${text}`;
        const Chevron = isCollapsed ? ChevronRightIcon : ChevronDownIcon;
        const Heading = this.props.headingTag;
        const headingContent = (
            <>
                {text}
                {count !== null && <CounterLabel className="k2-title-count">{count}</CounterLabel>}
            </>
        );
        return (
            <div
                className={`panel-title ${className}${isCollapsed ? ' k2-collapsed' : ''}${hasHeadingToggle ? ' k2-heading-disclosure' : ''}`}
                role="presentation"
                onClick={isCollapsed && !hasHeadingToggle ? () => this.toggleCollapsed() : undefined}
            >
                {hasHeadingToggle && (
                    <span className="k2-column-grip" title="Drag to reorder column" aria-hidden="true">
                        <GrabberIcon />
                    </span>
                )}
                <div className="k2-title-main">
                    <Heading className="k2-title-text">
                        {hasHeadingToggle ? (
                            <Button
                                block
                                size="small"
                                variant="invisible"
                                alignContent="start"
                                leadingVisual={Chevron}
                                aria-expanded={!isCollapsed}
                                title={collapseLabel}
                                onClick={() => this.toggleCollapsed()}
                            >
                                {headingContent}
                            </Button>
                        ) : (
                            headingContent
                        )}
                    </Heading>
                    {checkboxes.length > 0 && !isCollapsed && (
                        <div className="k2-title-options">
                            {_.map(checkboxes, checkbox => (
                                <label
                                    key={checkbox.id}
                                    className="panel-title-checkbox"
                                    htmlFor={checkbox.id}
                                >
                                    <Checkbox
                                        id={checkbox.id}
                                        name={checkbox.id}
                                        checked={!!checkbox.isChecked}
                                        onChange={checkbox.onChange}
                                    />
                                    {checkbox.label}
                                </label>
                            ))}
                        </div>
                    )}
                </div>
                <div className="k2-title-actions">
                    {!isCollapsed && children}
                    {onOpenAll && count > 0 && this.state.showOpenAllButtons && !isCollapsed && (
                        <Button
                            size="small"
                            onClick={onOpenAll}
                            title={`Open all ${count} items in new tabs`}
                        >
                            Open all
                        </Button>
                    )}
                </div>
                {collapseKey && !hasHeadingToggle && (
                    <IconButton
                        size="small"
                        variant="invisible"
                        className="k2-hide-toggle"
                        icon={Chevron}
                        aria-expanded={!isCollapsed}
                        aria-label={collapseLabel}
                        onClick={event => {
                            event.stopPropagation();
                            this.toggleCollapsed();
                        }}
                    />
                )}
            </div>
        );
    }
}

Title.propTypes = propTypes;
Title.defaultProps = defaultProps;
Title.displayName = 'Title';

export default Title;
