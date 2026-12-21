import React from 'react';

/** `{activeTags: String[], toggleTag: Function}` in lists whose tags filter the list, otherwise null */
const TagFilterContext = React.createContext(null);

export default TagFilterContext;
