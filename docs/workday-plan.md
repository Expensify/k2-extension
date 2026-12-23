# K2 Workday implementation plan

Proposed local pilot. The BugBot launcher and chat chip are the starting point. Each unchecked milestone below is a separately usable change. After each trial, record the date, examples, what went wrong, and whether to keep, revise, or revert. Keep private issue data in the companion.

## What a workday should feel like

Click **Start workday** once. K2 checks every assigned Daily, Weekly, and Monthly issue, including held issues hidden by display filters. A manager picks the first actionable issue in your K2 order. Its worker triages it, consults relevant precedents, and starts the next authorized step. If the worker needs you, it saves the evidence and question, releases the slot, and leaves a link to the session. Other issues continue. Your reply wakes the same issue with its history intact.

## Delivery checklist

1. **☑ Preview the queue.** Add **Preview workday** to the local dashboard. Use the saved order from `PanelIssues.js` and the existing GitHub connection to show rank, next actor, reason, source link, and last checked time. Check all three columns each morning. Dispatch top-to-bottom Daily, then Weekly, then Monthly. Use the full column for scheduling even when display filters hide cards. Issues with no column show **Set priority**. Hourly is outside the first pilot.
    - **Try it:** move a Weekly to the top, hide a held card, and include a PR with changes requested. Compare the preview's first choices and parked reasons with your own. This milestone makes zero model calls. Correct disagreements before enabling a worker.
    - **Pilot result, 2026-12-23:** the dashboard displayed Daily issues before Weekly issues and showed parked reasons. The user confirmed the visible order and classifications looked good. After manually reordering Daily issues, the user confirmed the preview reflected the new order. No assigned held issue was available for a manual check; a fixture verifies that a hidden `[HOLD]` issue stays parked in the Workday queue. Hold title matching is case insensitive.
2. **☐ Run one familiar issue.** Add **Start workday** and **Pause**. Extend the local companion with a durable queue and one worker. Automatically start the existing investigation skill for one eligible BugBot case. K2 supplies refreshed issue context from its GitHub connection. Show the session, activity, notes, model, and usage from the first paid run. Capture the wrap-up measurements below immediately.
    - **Try it:** use a fixture, then one real issue with a small turn allowance. Reload the dashboard and restart the companion mid-run. Reattach to the existing session or show that recovery needs attention. A second Start must never duplicate work. Pause stops new dispatches.
    - **Build status, 2026-12-23:** the one-issue Codex CLI pilot is implemented with a local SQLite run record, read-only mode, a 10-minute or 30-command cap, and visible activity, session link, and token usage. The fixture covers start, duplicate start, restart, Codex event capture, and linking without an extra summary-model call. A real issue trial is still required before this milestone is complete. This pilot starts one issue per click and does not yet dispatch continuously.
    - **Pilot check, 2026-12-23:** the first Start stopped before launching Codex because the unpacked extension lacked permission to reach the local companion. The Workday panel now offers **Allow local companion**, which opens the existing extension permission page. The user must click **Allow** there, then start again. No paid run was started in this check.
    - **First live run, 2026-12-23:** after permission was granted, K2 started the top ready Daily BugBot, [Expensify issue 720031](https://github.com/Expensify/Expensify/issues/720031). The run finished in 69 seconds and reported 464,466 input tokens, including 376,448 cached input tokens, and 2,351 output tokens. It linked a Codex session and displayed activity. The worker reported a logging risk but could not verify the latest event because production queries were excluded. These are token counts, not actual charges. The high input count makes a token or cost limit and narrower context a priority before continuous dispatch. Reload recovery and follow-up in the linked session still need a live check.
    - **Result history pilot:** store a structured final result for new runs and keep earlier reports readable. Add searchable issue history, older pages, and per-issue runs to K2. Show headline, findings, evidence, next step, next owner, session, and usage. Keep full reports and command activity behind toggles. Verify the first live run remains visible after reloading K2; do not start another paid run for this check. The **Needs you** response flow remains milestone 3.
    - **Build check, 2026-12-23:** companion version 6 serves result cards and history. The existing [Expensify issue 720031](https://github.com/Expensify/Expensify/issues/720031) run survived the schema update and appeared in search with its headline and next step. The local JavaScript tests, Python companion tests, lint, format check, and extension build passed. Browser display after an extension reload remains the manual check.
3. **☐ Park, notify, and resume.** Add a **Needs you** inbox and an optional desktop notification once per new decision. Include the evidence, exact proposed action, and approve, revise, or snooze controls. Park the worker while waiting. Recheck current evidence before carrying out an approved action.
    - **Try it:** exercise a query approval, a changed PR diff, a cleared hold, and review requests just under, exactly at, and over 24 hours. Confirm no duplicate reminders and no action under a stale approval.
4. **☐ Fill up to four issue slots.** Use one manager and one continuing issue session per active issue. Triage names the issue type, supporting evidence, workflow, next actor, and next step. Hand investigation, implementation, or QA the same record. Start with two slots, then try four. Respect board reorderings on the next dispatch.
    - **Try it:** park two workers and reorder an eligible issue. Verify the next two starts, answer a pending question, and recover the original issue history. Confirm four workers share one budget. Return to one slot if recovery or accounting is unreliable.
5. **☐ Teach a second workflow.** Add **Workflows** and pilot one recurring type beyond BugBot. Show the actual instructions, matching conditions, exceptions, evidence from distinct prior cases, and version each worker used. Allow edits and disabling. For unfamiliar cases, research comparable resolved issues and propose a path. Show the precedent and ask again on the next two or three matches. After roughly three successful distinct cases, offer to authorize that specific workflow for future matches.
    - **Try it:** replay a familiar case, a similar-looking exception, and a user correction. Verify the correction changes the next decision while the original run still shows which version it used.
6. **☐ Improve one measured bottleneck.** Build the daily summary and weekly improvement review from the events collected since milestone 2. Give the review its own visible allowance. Trial one approved change at a time.
    - **Try it:** choose a repeated friction point, establish a baseline, replay representative past cases, and compare the next few live matches. Record whether quality held up, time or token use improved, and the decision to keep, revise, or roll back.

## Issue states and approvals

- An active hold records its reason and release condition. Recheck every morning and when evidence changes. A cleared hold returns the issue to triage.
- Read linked PR feedback and checks before calling an issue “waiting on review.” If the next action is yours, resume the worker. Otherwise measure elapsed time from the outstanding review request or re-request. After more than 24 hours, draft one reminder with recipient, destination, and wording for approval. Record sent or snoozed reminders. If the timing is unknown, display that explicitly.
- Keep PR approval and query execution with the user at every learning level. Show the exact query, target, and scope or the diff and revision. Reconfirm materially changed requests. Keep external messages pending until approved. A learned workflow can prepare these artifacts.
- On a park, handoff, completion, or interruption, save the next owner, wake-up condition, session, and evidence. Revalidate assignment, holds, and approvals on resumption. A missed notification stays in the inbox. A failed refresh leaves the last observation visibly stale.

## What K2 stores and shows

The extension owns the board order and dashboard. The companion owns dispatch, issue history, workflow versions, and usage. Start with a local SQLite store in the companion's state directory. Use stable issue, run, turn, and decision IDs so reloads and retries preserve history. Keep records scoped to the signed-in user.

| View               | What the user sees and can do                                                                                                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Workday**        | Active workers, next issues in order, parked reasons, pending decisions, budget used and reserved, and Pause.                                                                                         |
| **Issue activity** | Timestamped actions, evidence links, concise findings, editable notes, session link, workflow version, next step, and cost.                                                                           |
| **Workflows**      | Procedures the agents actually read, linked successes and exceptions, approval limits, version history, and proposed improvements. Allow the user to correct, approve, disable, or revert a workflow. |

## Spend controls

Use ordinary code for sorting, timers, and detecting changed evidence. Give workers concise previous findings and relevant changes. If nothing actionable changed, no worker starts. Set a default model and daily and per-issue allowances before the paid pilot. Reserve capacity across active workers before dispatch. Use a turn cap if reliable pricing is unavailable. A final usage report can arrive after a turn, so show in-flight reservations and possible overrun.

Record provider, reported model, issue or shared-manager run, turn ID, input and cached tokens, output tokens, and cost source. Show daily and per-issue totals, including failed runs and child usage once. Mark incomplete usage explicitly. Distinguish API-equivalent estimates from actual charges and subscription usage. Start with Codex and validate the same contract for Claude later.

For premium escalation, show what the default model already tried, the precise unresolved question, and the proposed allowance. Approval covers that bounded use. The next step returns to the user's default model.

## Continuous improvement cadence

**At wrap-up or handoff:** derive active work time, time waiting on people or dependencies, repeated fetches, retries, turns, spend, and corrections from the activity record. Reuse the worker's existing checkpoint. Add a short friction note when something actually impeded the result. A long wait for a reviewer and a slow agent investigation should appear separately.

**At day's end:** aggregate those events in code. Surface the largest costs, active delays, and repeated failures with links to the affected issues. Record missing data. Interrupt during the day for immediate problems such as a retry loop or budget exhaustion. Routine optimization ideas can wait.

**Once a week:** give the default model a bounded review of the most consequential recurring problems. Rank candidate changes by frequency, estimated savings, implementation cost, and risk to quality. Put the best candidate in **Workflows** with examples, baseline, proposed change, success measure, quality check, and rollback. The user can approve, revise, defer, or reject it.

| Observed pattern                                                                          | Smallest experiment                                                                                                             |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Several issues need the same judgment or correction                                       | Revise the existing skill's matching condition or add one example. Propose a new skill if no existing procedure fits.           |
| A skill repeatedly loads unused context or misses the same decisive check                 | Trial a shorter default path or one conditional check. Compare verdict quality and tokens on the same cases.                    |
| Workers repeatedly ask a model to sort, calculate a deadline, or fetch unchanged evidence | Replace that step with deterministic code. Replay saved inputs and check freshness.                                             |
| Several workflows need the same authenticated operation and existing tools fall short     | Prototype one narrow integration. Consider an MCP tool when sharing it across workflows or providers justifies the maintenance. |

**Example experiment:** if BugBot workers repeatedly fetch unchanged PR history, count the extra reads and tokens. Trial reusing the last snapshot, verify a new review comment is still detected, and compare usage on the next matching issues. Save the result even if the experiment fails. Shared skills, integrations, and approval rules change only after review.

**Next session:** implement milestone 2 with one bounded worker and visible activity and usage. Stop at a working pilot before expanding concurrency.
