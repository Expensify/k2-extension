import React, {useEffect, useRef, useState} from 'react';
import PropTypes from 'prop-types';

const propTypes = {
    /** The text of the button that opens the menu */
    label: PropTypes.string.isRequired,

    /** A short note after the label, such as how many filters are active */
    note: PropTypes.string,

    /** What the menu holds */
    children: PropTypes.node.isRequired,
};
const defaultProps = {
    note: '',
};

function Dropdown(props) {
    const [isOpen, setIsOpen] = useState(false);
    const root = useRef(null);

    useEffect(() => {
        if (!isOpen) {
            return undefined;
        }
        const closeOnOutsideClick = event => {
            if (root.current.contains(event.target)) {
                return;
            }
            setIsOpen(false);
        };
        const closeOnEscape = event => {
            if (event.key !== 'Escape') {
                return;
            }
            setIsOpen(false);
        };
        document.addEventListener('mousedown', closeOnOutsideClick);
        document.addEventListener('keydown', closeOnEscape);
        return () => {
            document.removeEventListener('mousedown', closeOnOutsideClick);
            document.removeEventListener('keydown', closeOnEscape);
        };
    }, [isOpen]);

    return (
        <div className="k2-menu" ref={root}>
            <button
                type="button"
                className="k2-btn k2-menu-button"
                aria-expanded={isOpen ? 'true' : 'false'}
                onClick={() => setIsOpen(!isOpen)}
            >
                {props.label}
                {props.note && <span className="k2-menu-note">{props.note}</span>}
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                    <path
                        d="M2.5 4.5L6 8l3.5-3.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            </button>
            {isOpen && <div className="k2-menu-panel">{props.children}</div>}
        </div>
    );
}

Dropdown.propTypes = propTypes;
Dropdown.defaultProps = defaultProps;
Dropdown.displayName = 'Dropdown';

export default Dropdown;
