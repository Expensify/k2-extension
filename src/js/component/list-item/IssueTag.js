import React, {useContext} from 'react';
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
    if (!tagFilter) {
        return <span className={props.className}>{props.text}</span>;
    }

    const isActive = _.contains(tagFilter.activeTags, props.text);
    return (
        <button
            type="button"
            className={`${props.className} k2-tag-button`}
            aria-pressed={isActive ? 'true' : 'false'}
            title={
                isActive ? `Remove the "${props.text}" filter` : `Show only "${props.text}" issues`
            }
            onClick={() => tagFilter.toggleTag(props.text)}
        >
            {props.text}
        </button>
    );
}

IssueTag.propTypes = propTypes;
IssueTag.displayName = 'IssueTag';

export default IssueTag;
