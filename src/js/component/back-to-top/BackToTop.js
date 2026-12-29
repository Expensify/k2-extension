import React, {useEffect, useState} from 'react';

// The button appears this close to the end of the page
const SHOW_WITHIN_PX = 300;

function BackToTop() {
    const [isShown, setIsShown] = useState(false);

    useEffect(() => {
        const update = () => {
            const distanceToEnd =
                document.documentElement.scrollHeight - window.innerHeight - window.scrollY;

            // A page that fits in the window has nowhere to go back to
            setIsShown(window.scrollY > 0 && distanceToEnd < SHOW_WITHIN_PX);
        };
        update();
        window.addEventListener('scroll', update, {passive: true});
        return () => window.removeEventListener('scroll', update);
    }, []);

    if (!isShown) {
        return null;
    }
    return (
        <button
            type="button"
            className="k2-btn k2-back-to-top"
            aria-label="Back to top"
            title="Back to top"
            onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}
        >
            <svg width="16" height="16" viewBox="0 0 12 12" aria-hidden="true">
                <path
                    d="M2.5 7.5L6 4l3.5 3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
        </button>
    );
}

BackToTop.displayName = 'BackToTop';

export default BackToTop;
