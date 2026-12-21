import React from 'react';

function Legend() {
    return (
        <div className="k2-legend">
            <a
                className="btn btn-block"
                href="https://github.com/Expensify/App/issues/new/choose"
                target="_blank"
                rel="noopener noreferrer"
            >
                New /app Issue
            </a>
            <div className="issue reviewing">Under Review</div>
            <div className="issue overdue">Overdue</div>
            <div className="issue planning">Planning</div>
            <div className="issue contributor-assigned">Contributor Assigned</div>
            <div>
                <span className="owner">★</span> Issue owner
            </div>
            <div>☆ Issue is owned by someone else</div>
            <div className="issue">
                <sup>E</sup> External
            </div>
            <div className="issue">
                <sup>I</sup> Improvement
            </div>
            <div className="issue">
                <sup>T</sup> Task
            </div>
            <div className="issue">
                <sup>F</sup> New Feature
            </div>
            <div>
                <span className="label hourly">H</span> Hourly
            </div>
            <div>
                <span className="label daily">D</span> Daily
            </div>
            <div>
                <span className="label weekly">W</span> Weekly
            </div>
            <div>
                <span className="label monthly">M</span> Monthly
            </div>
            <div>
                <span className="label newhire">FP</span> First Pick
            </div>
            <div>
                <span className="label whatsnext">WN</span> WhatsNext
            </div>
        </div>
    );
}

Legend.displayName = 'Legend';

export default Legend;
