import React from 'react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import TableViewToggle from '../table-toggle/TableViewToggle';
import * as Preferences from '../../lib/actions/Preferences';
import AddAllToPlanButton from '../todo/AddAllToPlanButton';

const propTypes = {
    /** The text to display */
    text: PropTypes.string.isRequired,

    /** Number of panel issues */
    count: PropTypes.number,

    /** Callback to open all items in new tabs */
    onOpenAll: PropTypes.func,

    /** The GitHub issues and PRs listed, top to bottom, for the Add all to plan button */
    planEntries: PropTypes.arrayOf(PropTypes.object),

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

    /** The name the table view of the panel is saved under. Leave it out for a panel without one. */
    tableKey: PropTypes.string,
};

const defaultProps = {
    count: null,
    onOpenAll: null,
    planEntries: [],
    checkboxes: [],
    headingTag: 'h3',
    className: '',
    children: null,
    collapseKey: null,
    tableKey: null,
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
        this.setState(prevState => {
            Preferences.setPanelCollapsed(this.props.collapseKey, !prevState.isCollapsed);
            return {isCollapsed: !prevState.isCollapsed};
        });
    }

    render() {
        const {text, count, onOpenAll, planEntries, checkboxes, className, children, collapseKey} =
            this.props;
        const isCollapsed = !!collapseKey && this.state.isCollapsed;
        const collapseLabel = `${isCollapsed ? 'Expand' : 'Minimize'} ${text}`;
        const Heading = this.props.headingTag;
        return (
            <div
                className={`panel-title ${className}${isCollapsed ? ' k2-collapsed' : ''}`}
                // A minimized panel opens from anywhere on its header. The button stays the keyboard control.
                role="presentation"
                onClick={isCollapsed ? () => this.toggleCollapsed() : undefined}
            >
                <div className="k2-title-main">
                    <Heading className="k2-title-text">
                        {text}
                        {count !== null && <span className="k2-title-count">{count}</span>}
                    </Heading>
                    {checkboxes.length > 0 && !isCollapsed && (
                        <div className="k2-title-options">
                            {_.map(checkboxes, checkbox => (
                                <label
                                    key={checkbox.id}
                                    className="panel-title-checkbox"
                                    htmlFor={checkbox.id}
                                >
                                    <input
                                        type="checkbox"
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
                    {!isCollapsed && <AddAllToPlanButton entries={planEntries} />}
                    {onOpenAll && count > 0 && this.state.showOpenAllButtons && !isCollapsed && (
                        <button
                            type="button"
                            className="btn btn-sm k2-open-all"
                            onClick={onOpenAll}
                            title={`Open all ${count} items in new tabs`}
                        >
                            Open all
                        </button>
                    )}
                    {this.props.tableKey && !isCollapsed && (
                        <TableViewToggle tableKey={this.props.tableKey} text={text} />
                    )}
                </div>
                {collapseKey && (
                    <button
                        type="button"
                        className="btn btn-sm k2-open-all k2-text-toggle k2-hide-toggle"
                        aria-expanded={isCollapsed ? 'false' : 'true'}
                        aria-label={collapseLabel}
                        title={collapseLabel}
                        onClick={event => {
                            event.stopPropagation();
                            this.toggleCollapsed();
                        }}
                    >
                        <span className="k2-hide-text">{isCollapsed ? 'Show' : 'Hide'}</span>
                        {isCollapsed && (
                            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                                <path
                                    d={`M2.5 2.5h11v11h-11zM10 2.5v11${isCollapsed ? 'M5 6l2 2-2 2' : 'M7 6L5 8l2 2'}`}
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.3"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                />
                            </svg>
                        )}
                    </button>
                )}
            </div>
        );
    }
}

Title.propTypes = propTypes;
Title.defaultProps = defaultProps;
Title.displayName = 'Title';

export default Title;
