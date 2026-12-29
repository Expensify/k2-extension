import React, {useEffect, useState} from 'react';

// How far down the page the button appears
const SHOW_AFTER_PX = 600;

function BackToTop() {
    const [isShown, setIsShown] = useState(false);

    useEffect(() => {
        const update = () => setIsShown(window.scrollY > SHOW_AFTER_PX);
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
            onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}
        >
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path
                    d="M2.5 7.5L6 4l3.5 3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </svg>
            Back to top
        </button>
    );
}

BackToTop.displayName = 'BackToTop';

export default BackToTop;
