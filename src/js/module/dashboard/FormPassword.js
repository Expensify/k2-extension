import React from 'react';
import PropTypes from 'prop-types';
import {Banner, Button, Heading} from '@primer/react';
import {MarkGithubIcon} from '@primer/octicons-react';
import * as GitHubOAuth from '../../lib/GitHubOAuth';

const propTypes = {
    /** A callback function that is triggered after sign in succeeds */
    onFinished: PropTypes.func,
};
const defaultProps = {
    onFinished: () => {},
};

class FormPassword extends React.Component {
    constructor(props) {
        super(props);

        this.state = {
            isLoading: false,
            error: null,
        };

        this.handleOAuth = this.handleOAuth.bind(this);
    }

    /**
     * Handle OAuth authentication
     */
    async handleOAuth() {
        if (!GitHubOAuth.isOAuthAvailable()) {
            this.setState({
                error: 'Sign in is not available in this browser context.',
            });
            return;
        }

        this.setState({
            isLoading: true,
            error: null,
        });

        try {
            await GitHubOAuth.initiateOAuth();

            // OAuth success - token is stored automatically
            // Clear loading state before calling onFinished
            this.setState({
                isLoading: false,
                error: null,
            });

            // Trigger the callback function so we can move on
            this.props.onFinished();
        } catch (error) {
            this.setState({
                error: `Sign in failed: ${error.message}`,
                isLoading: false,
            });
        }
    }

    render() {
        const isOAuthAvailable = GitHubOAuth.isOAuthAvailable();

        return (
            <section className="k2-login-card" aria-labelledby="k2-sign-in-heading">
                <Heading as="h1" id="k2-sign-in-heading">
                    Sign in to K2
                </Heading>
                {this.state.error && (
                    <Banner variant="critical" layout="compact" title={this.state.error} />
                )}
                {!isOAuthAvailable && (
                    <Banner
                        variant="warning"
                        layout="compact"
                        title="Sign in is not available in this browser context."
                    />
                )}
                <p>Sign in with GitHub to view your assigned issues and pull requests.</p>
                <Button
                    variant="primary"
                    leadingVisual={MarkGithubIcon}
                    loading={this.state.isLoading}
                    onClick={this.handleOAuth}
                    disabled={!isOAuthAvailable}
                >
                    Continue with GitHub
                </Button>
            </section>
        );
    }
}

FormPassword.propTypes = propTypes;
FormPassword.defaultProps = defaultProps;

export default FormPassword;
