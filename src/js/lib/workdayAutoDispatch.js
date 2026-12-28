/**
 * Decide whether the tab that started a two-issue pilot may start its one follow-up.
 * The companion independently checks the parent run, fresh queue, pause, and budget.
 */
export default function workdayAutoDispatch(run, paused, trackedRunID, remaining, busy) {
    if (!trackedRunID || busy || (run && run.id === trackedRunID && run.status === 'running')) {
        return 'wait';
    }
    if (!run || run.id !== trackedRunID) {
        return 'stop';
    }
    return run.status === 'complete' && !paused && remaining > 0 ? 'start' : 'stop';
}
