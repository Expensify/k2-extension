import React, {useContext} from 'react';
import {Label} from '@primer/react';
import _ from 'underscore';
import PropTypes from 'prop-types';
import TagFilterContext from './ItemContext';

const propTypes = {
    /** The text of the status or tag */
    text: PropTypes.string.isRequired,

    /** The CSS classes that style it */
    className: PropTypes.string.isRequired,
};

function IssueTag(props) {
    const tagFilter = useContext(TagFilterContext);
    const isStatus = props.className.includes('k2-status');
    if (!tagFilter) {
        return isStatus ? (
            <span className={props.className}>{props.text}</span>
        ) : (
            <Label>{props.text}</Label>
        );
    }

    const isActive = _.contains(tagFilter.activeTags, props.text);
    const Tag = isStatus ? 'button' : Label;
    const tagProps = isStatus ? {} : {as: 'button', variant: isActive ? 'accent' : 'default'};
    return (
        <Tag
            // eslint-disable-next-line react/jsx-props-no-spreading -- Only Primer Label accepts the polymorphic props.
            {...tagProps}
            type="button"
            className={`${props.className} k2-tag-button`}
            aria-pressed={isActive ? 'true' : 'false'}
            title={
                isActive ? `Remove the "${props.text}" filter` : `Show only "${props.text}" issues`
            }
            onClick={() => tagFilter.toggleTag(props.text)}
        >
            {props.text}
        </Tag>
    );
}

IssueTag.propTypes = propTypes;
IssueTag.displayName = 'IssueTag';

export default IssueTag;
