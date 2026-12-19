import React from 'react';
import ReactNativeOnyx from 'react-native-onyx';
import ONYXKEYS from '../../ONYXKEYS';
import * as Preferences from '../../lib/actions/Preferences';

class Toggle extends React.Component {
    constructor(props) {
        super(props);
        this.state = {
            showOpenAllButtons: Preferences.getShowOpenAllButtons(),
        };
        this.onyxConnection = null;
    }

    componentDidMount() {
        this.onyxConnection = ReactNativeOnyx.connect({
            key: ONYXKEYS.PREFERENCES,
            callback: () => {
                this.setState({showOpenAllButtons: Preferences.getShowOpenAllButtons()});
            },
        });
    }

    componentWillUnmount() {
        if (!this.onyxConnection) {
            return;
        }
        ReactNativeOnyx.disconnect(this.onyxConnection);
    }

    handleToggle() {
        this.setState(prevState => {
            const newValue = !prevState.showOpenAllButtons;
            Preferences.setShowOpenAllButtons(newValue);
            return {showOpenAllButtons: newValue};
        });
    }

    render() {
        return (
            <button
                type="button"
                className="k2-chip k2-show-open-all"
                aria-pressed={this.state.showOpenAllButtons ? 'true' : 'false'}
                onClick={() => this.handleToggle()}
            >
                {this.state.showOpenAllButtons ? 'Open all buttons: On' : 'Open all buttons: Off'}
            </button>
        );
    }
}

export default Toggle;

// vim: set ts=4 sw=4 et:
