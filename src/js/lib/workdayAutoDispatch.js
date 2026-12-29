/**
 * Decide whether a durable one-worker batch needs another fresh issue check.
 * The companion independently checks the parent run, pause, and budget.
 */
export default function workdayAutoDispatch(run, paused, dispatch, busy, attemptedRunID) {
    if (!dispatch || !dispatch.active || paused || busy || !run || run.status === 'running') {
        return 'wait';
    }
    if (run.id !== dispatch.last_run_id || run.status !== 'complete') {
        return 'stop';
    }
    return dispatch.remaining > 0 && attemptedRunID !== run.id ? 'start' : 'wait';
}
