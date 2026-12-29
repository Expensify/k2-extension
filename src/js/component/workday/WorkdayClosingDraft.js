import React, {useState} from 'react';
import PropTypes from 'prop-types';
import * as Todo from '../../lib/actions/Todo';
import buildClosingDraft from '../../lib/workdayClosingDraft';

export default function WorkdayClosingDraft({decision, issue = null}) {
    const saved = decision.closure.saved;
    const [edit, setEdit] = useState(null);
    const [baseline, setBaseline] = useState(null);
    const [feedback, setFeedback] = useState('');
    const [saving, setSaving] = useState(false);
    if (!issue || issue.state !== 'OPEN') {
        return (
            <p>
                The closing draft needs a current open issue. Use Refresh requests to check GitHub.
            </p>
        );
    }
    const draft = edit || saved || buildClosingDraft(decision, issue);
    function update(change) {
        if (!edit) {
            setBaseline(saved);
        }
        setEdit({...draft, ...change});
        setFeedback('');
    }
    async function save() {
        setSaving(true);
        try {
            const result = await Todo.workdayRequest('closure-save', {
                id: decision.id,
                draft,
                expected: baseline,
            });
            if (!result.success) {
                throw new Error(result.error);
            }
            setBaseline(draft);
            setFeedback('Draft saved on this computer.');
        } catch (error) {
            setFeedback(error.message);
        } finally {
            setSaving(false);
        }
    }
    async function copy() {
        try {
            await navigator.clipboard.writeText(draft.body);
            setFeedback('Closing comment copied.');
        } catch {
            setFeedback('Select the draft text and copy it manually.');
        }
    }
    return (
        <fieldset>
            <legend>Closing draft</legend>
            <label>
                GitHub close reason
                <select
                    value={draft.reason}
                    disabled={saving}
                    onChange={event => update({reason: event.target.value})}
                >
                    <option value="">Choose a reason</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="NOT_PLANNED">Not planned</option>
                </select>
            </label>
            <label htmlFor={`k2-close-${decision.id}`}>Closing comment</label>
            <textarea
                id={`k2-close-${decision.id}`}
                rows={7}
                style={{display: 'block', width: '100%'}}
                maxLength={6000}
                placeholder="Add the reason and supporting evidence before closing."
                value={draft.body}
                disabled={saving}
                onChange={event => update({body: event.target.value})}
            />
            <button
                type="button"
                className="btn btn-sm"
                disabled={saving || !edit || !draft.body.trim() || !draft.reason}
                onClick={save}
            >
                Save draft locally
            </button>{' '}
            <button
                type="button"
                className="btn btn-sm"
                disabled={!draft.body.trim()}
                onClick={copy}
            >
                Copy closing comment
            </button>{' '}
            <a href={issue.url} target="_blank" rel="noreferrer">
                Open issue
            </a>
            <p role="status">{feedback}</p>
        </fieldset>
    );
}
WorkdayClosingDraft.propTypes = {decision: PropTypes.object.isRequired, issue: PropTypes.object};
