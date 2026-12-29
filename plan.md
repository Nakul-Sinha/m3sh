# m3sh build plan

Status: in progress. A box is `[x]` only when its check has passed. Written 2026-12-27 against commit `b5f5e94945`.

This is the working document for a long build across many sessions. Any agent on any account should be able to open it, find the first unchecked step, and continue. Section 9 says how.

Contents: 1 Goal, 2 What exists, 3 Decisions, 4 Architecture, 5 Component design, 6 Phases, 7 Testing and speed, 8 Risks, 9 How to run this build, 10 Progress log.

## 1. Goal

One desktop app that pools 4 Codex accounts and 1 Claude account (and any provider added later) so that:

1. Every account and its remaining usage is visible in the left sidebar.
2. It is obvious which account is working on what.
3. A task moves from one account to another without losing the goal, plan or state, by button or automatically before the account runs out.
4. All agents on a project share one context space.
5. A lead agent can split work across accounts in parallel, with the user confirming who does what.
6. Model and effort are selectable for every account.

Not in scope: mobile UI, upstream sync, a native rewrite of the Electron app, moving hidden reasoning between providers (impossible), and running accounts through anything other than their own CLI sign-in.

### Done means

- A real task started on Claude is finished by Codex, and the reverse, with no restating by the user.
- Draining an account to 5% moves its threads to another account with no user action.
- A lead plans at least 3 tasks, the user confirms them in one popup, and 3 accounts work in separate worktrees and merge back.
- Speed is no worse than the Phase 0 baseline (section 7).

## 2. What exists and what is missing

Checked in the source, not assumed.

| Need                           | Already in the code                                                                                                                | Missing                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Several accounts               | Provider instances (`packages/contracts/src/providerInstance.ts`), Codex shadow homes, Claude config dirs                          | Guided setup for 5 accounts, homes on G:                                                           |
| Usage per account              | `usageLimits.windows` on each provider snapshot, already sent to the client. Codex and Claude both push live updates during a turn | Sidebar display                                                                                    |
| Switching provider in a thread | `ProviderSwitchService`, `ContextHandoffService`, `message.dispatch` with a `modelSelection`                                       | A written brief, a button, automation                                                              |
| History carried over           | `handoffBudget.ts`, picks items by priority                                                                                        | Hard ceiling of 64,000 bytes (about 16k tokens). Raising the env setting above 16,000 does nothing |
| Resume after a limit           | `UsageLimitRecoveryWorker` waits for the same account to reset                                                                     | Moving to another account                                                                          |
| Agents reading other threads   | `t3_thread_read`, `t3_thread_search`, `t3_thread_send`                                                                             | Shared project memory                                                                              |
| Parallel work                  | `delegate_task`, `ThreadLaunchService`, worktree isolation, thread groups                                                          | Task board, account suggestion, confirm step                                                       |
| Model and effort               | Per thread, with global and project defaults                                                                                       | Default per account                                                                                |

Findings that shaped the design:

- **Delegation needs a running parent.** `delegated_task.request` is rejected once the lead's turn ends. The user may confirm much later, so parallel workers cannot be delegated subagents.
- **The event log is not permanent storage.** It keeps only a bounded replay window, so the context space needs its own tables.
- **Codex does not report its context window before the first turn.** The budget then falls back to 128k tokens. Claude does report it.
- **Usage is polled every 5 minutes by default** outside live turn updates. That is too slow near a limit. Claude's live updates are also throttled and sometimes omit the percentage.
- **"Handoff" is already taken.** `ThreadHandoffDialog`, `HandoffRequestCard` and `t3_thread_handoff` move a thread to another machine. Our feature is named **hand over** in the UI and `AccountHandover` in code.
- **Outside agents can already connect to the app's MCP server**, so an MCP version of the context space is mostly exposure and measurement, not a second system.

## 3. Decisions

### Settled by the user

| Topic                    | Decision                                                                          |
| ------------------------ | --------------------------------------------------------------------------------- |
| Thread after a hand over | Same thread continues                                                             |
| Brief                    | Written by the working account, same model, same session (keeps the prompt cache) |
| Manual hand over         | Preview and edit first, with a "send directly" option                             |
| Thresholds               | Notify at 20% and 10% left. At 5% write the brief and switch automatically        |
| Parallel assignment      | Lead suggests. One popup, tap an account name to change it, then Confirm          |
| Parallel workspace       | One worktree per task                                                             |
| Context space            | Inside the app first. Compare against an MCP version, keep the better one         |
| Accounts                 | CLI sign-in only. Homes on G:                                                     |
| Platform                 | Desktop only, Electron stays, speed is a hard requirement                         |
| Upstream                 | No sync                                                                           |

### Defaults chosen here (change any of them)

- Sidebar shows the window closest to running out, with the others on hover.
- Next account: most usage left. Accounts under 20% are skipped.
- An automatic switch sends the brief without a preview, because waiting would spend the last of the quota.
- If no account qualifies, nothing switches. The thread waits for the reset as it does today, and the user is told.
- History budget: 25% of the target model's window, minimum 16k, maximum 100k tokens.
- At most 3 parallel workers at once until the machine proves it can take more.

## 4. Architecture

```
 Desktop app (Electron shell, React UI)
 +--------------------+  +---------------------+  +----------------------+
 | Sidebar: Accounts  |  | Composer: Hand over |  | Team popup and board |
 +---------+----------+  +----------+----------+  +-----------+----------+
           |  provider snapshots    |  RPC commands           |  RPC + stream
 ==========|========================|=========================|=============
 Server    |                        |                         |
 +---------v----------+   +---------v----------+   +----------v---------+
 | AccountUsage       |-->| AccountHandover    |   | TeamBoard          |
 | percent, threshold |   | brief, switch,     |<--| proposal, launch,  |
 | crossing, ranking  |   | recovery           |   | wake lead, merge   |
 +---------^----------+   +----+----------+----+   +----+----------+----+
           |                   |          |             |          |
           |                   |     +----v-------------v----+     |
           |                   |     | ContextSpace          |     |
           |                   |     | goal, plan, tasks,    |     |
           |                   |     | decisions, briefs,    |     |
           |                   |     | results               |     |
           |                   |     +----^------------------+     |
           |                   |          | t3_space_* tools       |
 +---------+----------+   +----v----------+--------+   +-----------v--------+
 | Provider adapters  |<--| Existing orchestrator  |<--| ThreadLaunchService|
 | Claude, Codex, ... |   | + ContextHandoffService|   | (existing)         |
 +--------------------+   +------------------------+   +--------------------+
```

Four new server services. Each is an Effect service with its own store and thin RPC and MCP handlers.

### Rules that hold everywhere

1. **Provider agnostic.** New services read instance ids, capabilities and usage windows. They never check for "codex" or "claude". Anything provider specific goes in the adapter.
2. **The orchestrator stays pure.** New services drive it with existing commands and react to its events. They do not add I/O to it.
3. **Durable before acting.** Every step is stored before its side effect, and every command id is derived from the record id, so a restart repeats nothing and loses nothing.
4. **One owner per fact.** Conversation: thread log. Project knowledge: context space. Task state: team board. Usage: provider snapshot.
5. **Small wire.** Lists send ids, status and short text. Bodies load on demand.

### Data model

New tables in `statev2.sqlite`, added as migrations after 133.

| Table                     | Key fields                                                                                                                                      |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `context_space_entries`   | id, project_id, kind, title, body, status, revision, author_thread_id, author_instance_id, source_run_id, created_at, updated_at, superseded_by |
| `account_handovers`       | id, thread_id, from_instance_id, to_selection, trigger, state, brief_entry_id, source_run_id, target_run_id, failure, created_at, updated_at    |
| `usage_threshold_notices` | instance_id, window_id, resets_at, threshold (unique together, so each fires once per window)                                                   |
| `team_plans`              | id, project_id, lead_thread_id, state, base_ref, created_at                                                                                     |
| `team_tasks`              | id, plan_id, title, brief, acceptance, file_scope, depends_on, suggested_selection, chosen_selection, state, thread_id, branch, result_entry_id |

New optional fields on `ProviderInstanceConfig`: `defaultModelSelection` (model and options) and `handover` (`allowAsTarget`). New server setting: `accountHandover` (`enabled`, thresholds).

## 5. Component design

### 5.1 AccountUsage

Turns raw windows into one answer: how much is left, for this account and model.

- `remainingPercent = 100 - max(usedPercent)` over windows that apply to the model (`modelIds` empty or matching). An expired window counts as reset only after a fresh reading.
- States: `ok`, `low` (20 or less), `critical` (10 or less), `handover` (5 or less), `exhausted`, `unknown` (no access, failed or stale reading). `unknown` is never shown as 100% and never chosen automatically.
- The calculation is a pure function in `packages/shared`, so the server and UI cannot disagree.
- While an account is at 25% or less and has a running turn, only that account is re-read every 60 seconds.
- `rankTargets(thread)` returns accounts that are enabled, signed in, allowed as targets, support hand over, and have at least 20% left. Order: most left, then fewest running threads. Threads already on their way to an account count as running there, so five threads do not all pile onto one.

### 5.2 ContextSpace

One per project, stored in the database rather than the repo, so every worktree and account sees the same thing immediately.

| Kind       | Holds                                        | Written by                             |
| ---------- | -------------------------------------------- | -------------------------------------- |
| `goal`     | What is being built, constraints, non-goals  | User, or lead with the user's approval |
| `plan`     | Current plan                                 | Lead or working agent                  |
| `decision` | Choice, reason, rejected options             | Any agent                              |
| `finding`  | Gotchas and dead ends                        | Any agent                              |
| `brief`    | Hand over briefs                             | AccountHandover                        |
| `result`   | Latest build and test outcomes, task results | Any agent, TeamBoard                   |

**How agents get it**

1. **First turn of a provider session:** a snapshot of at most 4k tokens goes in with the prompt: goal and plan in full where they fit, then recent decisions, active tasks, latest results, and an index of the rest by id.
2. **Later turns:** a short "changed since you last looked" note, at most 500 tokens, and only if another thread changed something.
3. **On demand:** `t3_space_read` (list, read, search).

It is attached to the prompt, not the system instructions, because changing those would invalidate the prompt cache. The snapshot is built by plain code, with no model call.

**Writing:** `t3_space_write` creates, updates or supersedes an entry. Updates must name the revision they read, so two agents cannot silently overwrite each other. Entries are capped at 16 KB. The server records author, thread and account. Agents cannot change `goal` without approval.

**Safety:** entries are labelled as reference material, not instructions, the same framing the existing history transfer uses. Tool descriptions forbid secrets.

**UI:** a Context tab in the right panel to read, edit, remove and restore entries.

### 5.3 AccountHandover

```
 requested -> briefing -> ready -> switching -> done
                 |          |          |
                 |          |          +-> failed (old account stays selected, retry offered)
                 |          +-> cancelled (manual only)
                 +-> server-built brief when the agent cannot write one -> ready
```

**The brief.** The agent calls `t3_handover_brief` with fixed sections: Task, Plan, Done, In progress, Left, Decisions, Dead ends, Key files, How to verify, Next step. The server adds facts it can prove itself: original request word for word, branch, changed files, last test commands and results, open questions.

**Sequence**

1. Store the hand over with its target.
2. Get the brief. Running turn: steer the agent to finish its current step, write the brief and end the turn. Idle thread: start a short turn for it.
3. Manual: show the editable preview. Automatic: go straight on.
4. Wait until the old run has fully ended, then dispatch one message with the new account's `modelSelection` and the brief. The existing switch and history code does the rest.
5. Record it as done once the new account's turn has started. Save the brief to the context space.

**When the agent cannot write the brief.** If none arrives within 3 minutes, usage reaches 1%, or the account hits its limit, the turn is stopped and the server builds the brief from stored data. No model call is needed, so this works at 0%.

**Special cases**

| Case                                   | Behaviour                                                                           |
| -------------------------------------- | ----------------------------------------------------------------------------------- |
| Codex to Codex, same shared home       | The native session resumes with everything. The brief is still sent, history is not |
| Waiting on an approval or question     | Automatic switch waits for the answer. The user is told why                         |
| Messages queued by the user            | Held during the switch, then delivered to the new account in order                  |
| Background shell or dev server running | Listed in the brief. Never killed silently                                          |
| Same-account auto-resume is armed      | Cancelled when a switch starts, so the task never runs twice                        |
| Target refuses the turn                | Try the next ranked account once, then stop and tell the user                       |
| Attachments                            | Not replayed by the existing code. The brief lists them by path                     |
| App restarts midway                    | Continues from the stored state                                                     |

**Loop guard:** at most 3 automatic switches per thread per hour.

**Hand over button.** In the composer controls, plus the command palette and thread menu. It opens the account list with percent left, model and effort. Unavailable accounts stay visible with the reason.

### 5.4 History budget

Replaces the fixed ceiling in `packages/provider-core/src/server/handoffBudget.ts`.

```
target  = clamp(25% of model window, 16k, 100k)      tokens
room    = window - already used - this message - work reserve
history = max(0, min(target, room))
```

| Model window   | History |
| -------------- | ------- |
| 128k           | 32k     |
| 200k           | 50k     |
| 400k and above | 100k    |

- Size is counted in tokens (about 4 bytes each, plus a 15% safety margin), not one token per byte.
- Always kept, outside the history share: original request, brief, context snapshot, latest user message.
- Items left out stay listed by id for `t3_thread_read`.
- The Codex adapter gains a context window lookup so it stops falling back to 128k.
- `T3CODE_CONTEXT_HANDOFF_TOKEN_CAP` stays as an override, and its documented range becomes true.

Why not more: the slice is sent uncached on the new account, so 100k tokens is paid in full on the first turn. Long raw transcripts also carry abandoned plans that pull an agent off course. The brief and goal protect direction, and the history supplies detail.

### 5.5 TeamBoard (parallel mode)

1. The user asks a lead to plan. The lead writes the goal and plan to the context space.
2. The lead calls `t3_team_propose` with tasks: title, brief, acceptance check, files it will touch, dependencies, suggested account, model and effort. It sees live usage per account when choosing.
3. The server validates: no dependency cycles, accounts exist, and overlapping file scopes are flagged.
4. **The popup appears.** One row per task. Tapping the account name opens the account list with percent left. Model and effort are changeable too. One **Confirm** button. Closing it keeps the proposal in the lead's thread for later.
5. On confirm the server launches ready tasks with `ThreadLaunchService`: a normal thread, own worktree and branch, chosen account, all in one thread group.
6. When a task finishes, its result goes to the context space, dependent tasks start, and the lead is woken with a message.
7. The lead merges branches one at a time into an integration branch, running each acceptance check. It never merges to main. Conflicts go back to the task's thread.

Workers are ordinary threads because delegated ones need a running parent. This also means they can be opened, messaged and handed over like any other, and they survive the lead being handed over.

Task states: `proposed`, `blocked`, `ready`, `running`, `review`, `merged`, `failed`, `cancelled`.

**Board UI:** tasks grouped by state, each with account, model, effort, elapsed time and thread link. The sidebar account row shows how many threads that account is running.

## 6. Phases

Order matters. Each phase leaves the app working and is one pull request. Steps marked (P) can run in parallel with their neighbours because they touch different files.

### Phase 0: Groundwork

Goal: a safe, measured starting point.

- [x] 0.1 Write `docs/operations/06_agent-workflow.md` from section 9 and link it from AGENTS.md.
- [x] 0.1b Run CI on the fork with GitHub-hosted runners, and turn off the upstream release, preview and mobile workflows.
- [ ] 0.2 Free space. C: had about 15 GB free on 2026-12-27. Point dev state and worktrees at G:. Stop if C: is under 10 GB.
- [ ] 0.3 Run the app from this checkout (`vp run dev`, then `vp run dev:desktop`) with the Replay provider. Fix only what blocks it on Windows.
- [ ] 0.4 Record baselines: `profile:startup`, `report:client`, `report:server`, `report:wire`. Keep results outside the repo.
- [x] 0.5 Add a dev-only way to set fake usage on an instance. Phases 1, 6 and 7 cannot be tested without it.
- [ ] 0.6 Spike: steer a running Claude turn and a running Codex turn to stop and write a brief. Record how long each takes and what it costs.
- [ ] 0.7 Spike: one Codex shadow home on G: with Windows junctions. Confirm a thread resumes across two Codex accounts.

Exit: app runs, baselines saved, both spikes answered. If 0.6 fails for a provider, that provider always uses the server-built brief. If 0.7 fails, Codex accounts use separate homes and portable history.

### Phase 1: Accounts in the sidebar

Goal: "codex 1: 80%, codex 2: 68%, claude: 99%", always visible.

- [x] 1.1 Usage calculation and states in `packages/shared`, with unit tests for model-specific, expired and missing windows.
- [x] 1.2 `SidebarAccounts` component between the thread list and footer: colour, name, percent, small bar, running count. Collapsible.
- [x] 1.3 (P) Hover details: every window, reset time, plan.
- [~] 1.4 (P) Clear states for "needs usage access", "signed out" and "unavailable", each with its fix.
- [x] 1.5 Click an account to filter the thread list to it, with a visible way to clear the filter.
- [x] 1.6 Subscribe narrowly so a usage tick never re-renders the thread list.

Files: new `apps/web/src/components/sidebar/SidebarAccounts.tsx`, small edits to `Sidebar.tsx`, `packages/shared`.
Verify: fake usage at 100, 20, 5, 0 and unknown. React profile shows no thread row renders on a tick.

### Phase 2: Account setup and defaults

Goal: five accounts connected, each with its own model and effort.

- [x] 2.1 Per-account default model in server settings (`accountDefaultModelSelections`). `allowAsTarget` moves to step 5.1, where hand over first reads it.
- [x] 2.2 A project or global default wins for new threads. The account default applies when an account is chosen without a model (automatic pick now, hand over and team tasks later).
- [x] 2.3 Default model and effort control on each provider card.
- [ ] 2.4 (P) Usage access requested as a step when adding an account.
- [ ] 2.5 (P) Home folder choice when adding an account, suggesting G:.
- [ ] 2.6 With the user present: sign in 4 Codex accounts and 1 Claude account. Agents never handle credentials.

Files: `providerInstance.ts`, `settings.ts`, `AddProviderInstanceDialog*`, provider cards.
Verify: all five show a live percentage. A new thread on each uses its own default.

### Phase 3: Bigger history budget

Goal: enough history to continue properly, sized to the model.

- [x] 3.1 Token-based budget from section 5.4, with updated tests in `ContextHandoffBudget.test.ts`.
- [x] 3.2 Context window lookup in the Codex adapter.
- [ ] 3.3 Check Codex and Claude both accept a 100k-token transfer without truncating or rejecting it.
- [x] 3.4 Correct `docs/user/portable-handoffs.md`.
- [ ] 3.5 Build the hand over eval in `evals/`: same long task, switched midway, at 16k, 50k and 100k. Score: finished correctly, drift from the goal, repeated work, tokens used.

Exit: the eval picks the final percentage and ceiling. It costs quota or API money, so get the user's approval before running it.

### Phase 4: Context space

Goal: every agent on a project knows the goal, plan, decisions and results.

- [x] 4.1 Contracts, migration, store and `ContextSpace` service with revisions.
- [x] 4.2 Snapshot builder with a hard token limit.
- [x] 4.3 Attach the snapshot on the first turn and the change note on later turns, in `ProviderTurnStartService`.
- [x] 4.4 (P) MCP tools `t3_space_read` and `t3_space_write`. The tool descriptions carry the guidance, so no separate instruction section.
- [x] 4.5 (P) RPC methods, permissions and live updates to the client.
- [x] 4.6 Context tab in the right panel.
- [ ] 4.7 Eval cases in `evals/mcp-tool-use`: records a decision, reads before repeating work, does not write on trivial tasks.

Verify: a decision made on Claude in one worktree is used by Codex in another without being told. An unchanged space adds zero tokens to later turns.

### Phase 5: Hand over button

Goal: move a running or idle task to any account in a few clicks.

- [ ] 5.1 Contracts, migration, store and state machine, with tests for every transition and for restart in each state. The manual hand over is one server call and needs none of this; build it with the agent brief and phase 6.
- [x] 5.2 `t3_handover` tool: the working agent writes the brief and picks the account when the user asks. Not yet tried with a real model (issue 11).
- [x] 5.3 Server-built brief from stored data.
- [~] 5.4 Switch step: stop or wait, then send on the new account. Armed auto-resume and messages already queued are not handled yet. Live checks: issue 11.
- [~] 5.5 (P) Composer button and account list. Accounts that cannot take over are hidden, not shown with the reason.
- [x] 5.6 (P) Preview and edit dialog, with "send directly".
- [~] 5.7 Command palette entry and agent tool done. Thread menu entry still to do.
- [ ] 5.8 Timeline row showing from, to and the brief.

Verify with real accounts: Claude to Codex, Codex to Claude, Codex to Codex, while idle and while running, and with the app killed during each state.

### Phase 6: Automatic hand over

Goal: running out never stops the work.

- [x] 6.1 Threshold detection on every usage update, each notice firing once per window.
- [x] 6.2 In-app and Windows notifications at 20% and 10%, with a "Hand over now" action on a thread using that account.
- [ ] 6.3 Faster usage reads for accounts at 25% or less with a running turn.
- [x] 6.4 Automatic switch at 5%, using target ranking. Checked on every usage update.
- [ ] 6.5 Fallback for an account that reaches its limit before the brief.
- [~] 6.6 Loop guard (3 moves an hour per thread) and no-target skip done. Telling the user when there is no target is still to do.
- [~] 6.7 On or off setting, off by default until issue 11 is checked. Thresholds and which accounts may receive work are still to do.

Verify: with fake usage, drain 100 to 0 slowly, in one jump, with 5 threads at once, and with no valid target. Then once with a real account.

### Phase 7: Parallel team mode

Goal: one plan, several accounts, one confirm.

- [ ] 7.1 Contracts, migration, store and `TeamBoard` service.
- [ ] 7.2 `t3_team_propose` and `t3_team_status` tools, with live usage in the response.
- [ ] 7.3 Launch, dependency order, concurrency limit and waking the lead.
- [ ] 7.4 (P) Confirm popup with account override.
- [ ] 7.5 (P) Board view.
- [ ] 7.6 Integration branch flow and conflict return.
- [ ] 7.7 Cancel, retry and reassign a task. Clean up worktrees only after merge, and never with uncommitted changes.
- [ ] 7.8 Eval cases: sensible split, no overlapping files, respects the user's override.

Verify: a real 3-task feature across 3 accounts, one of which is handed over midway.

### Phase 8: Context space comparison

Goal: answer "built in or MCP" with numbers.

- [ ] 8.1 Three arms on the same tasks: no space, tools only (what an external MCP can offer), and built in (tools plus automatic snapshot).
- [ ] 8.2 Measure task success, drift, repeated work, tokens and time to first useful action.
- [ ] 8.3 Keep the winner. If tools only is within noise, remove the automatic snapshot, since less code is better.
- [ ] 8.4 Optional: allow outside agents to use the space tools through the existing MCP endpoint.

### Phase 9: Finish and install

- [ ] 9.1 Compare all speed measurements with Phase 0 and fix regressions.
- [ ] 9.2 One week of real use, with issues logged and fixed.
- [ ] 9.3 Windows installer (`dist:desktop:win:x64`), with its own app identity and data folder so it cannot collide with a T3 Code install, and with T3 Code's updater disabled so it cannot replace m3sh.
- [ ] 9.4 User docs for accounts, hand over, context space and team mode. Update the README and the FAQ entry about account switching.

### Dependencies

```
0 -> 1 -> 2 -> 6
0 -> 3 -> 5 -> 6 -> 7 -> 9
0 -> 4 -> 5
     4 -> 7
     4 -> 8 -> 9
```

Phases 1, 3 and 4 can run at the same time after Phase 0, on different accounts in separate worktrees. Migrations are numbered at merge time to avoid clashes.

First useful release: Phases 0 to 5. That gives visible usage, shared context and manual hand over.

## 7. Testing and speed

| Layer                               | Used for                                              |
| ----------------------------------- | ----------------------------------------------------- |
| Unit                                | Usage calculation, budget, ranking, state transitions |
| Integration with replayed providers | Switch, restart recovery, queue handling, team launch |
| Browser tests                       | Sidebar accounts, popup, preview dialog               |
| Scenarios (`vp run scenarios`)      | One full path per phase, on the free Replay provider  |
| Evals                               | Anything a model reads: tools, briefs, snapshots      |
| Real accounts                       | Once at the end of each phase, on the cheapest model  |

Every step: `vp test run <files>` and `vp run typecheck`. Every phase: `vp run check:changed`, then one pass through the real desktop app.

Speed limits, compared on the same machine with the repo's `ab` mode:

| Measure                           | Limit                                   |
| --------------------------------- | --------------------------------------- |
| Cold start, thread switch, typing | No measurable regression from Phase 0   |
| Usage update                      | Re-renders the accounts list only       |
| Added time before a turn starts   | Under 20 ms for the context snapshot    |
| Hand over click to account list   | Under 100 ms                            |
| Wire size on opening a thread     | No increase beyond the new handover row |
| Idle CPU                          | No new polling when no account is low   |

No continuously running animations.

## 8. Risks

| Risk                                  | Effect                                                                                 | Response                                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Provider terms on switching accounts  | An account could be limited or banned. T3 Code leaves this feature out for that reason | The user has accepted this. Off switch, per-account opt-out, loop guard, and only official CLIs |
| Usage jumps past 5% in one step       | No time for a brief                                                                    | Server-built brief needs no quota                                                               |
| Agent ignores the request for a brief | Switch stalls                                                                          | 3 minute limit, then server-built brief                                                         |
| Poor brief                            | New agent drifts                                                                       | Original request word for word, provable facts from the server, evals                           |
| Context space fills with noise        | Worse than no memory                                                                   | Hard limits, superseding, evals that punish needless writes                                     |
| Low disk space with many worktrees    | Builds fail, data at risk                                                              | Worktrees on G:, 3 worker limit, space check before launch                                      |
| Parallel agents edit the same files   | Merge conflicts                                                                        | File scopes, overlap warning, one-at-a-time merges                                              |
| CLI updates change protocols          | Adapters break, and no upstream sync brings fixes                                      | Note working CLI versions, update one account first, pick single upstream fixes when needed     |
| Orchestrator is 19,000 lines          | Easy to break                                                                          | New services stay outside it. Any edit there needs an integration test                          |

## 9. How to run this build

**Starting a session**

1. Read AGENTS.md, then this file, then the last progress log entry.
2. Load the toolchain (`. .\scripts\dev-env.ps1`). Check `git status` and free disk space.
3. Take the first unchecked step whose dependencies are met. Mark it `[~]` with the account name.

**Working**

- One branch per phase. Parallel steps use their own worktree next to this checkout.
- One step, one owner. Only the owner edits its files. These shared files have one owner at a time: `orchestrationV2.ts`, `settings.ts`, `rpc.ts`, `Orchestrator.ts`, `ProviderTurnStartService.ts`, `Sidebar.tsx`, `ChatComposer.tsx`, `Migrations.ts`.
- Read the matching doc in `docs/internals/` before changing an area.
- If a finding contradicts this plan, update the plan first, then the code.

**Finishing a step**

- Its check passes and the output was seen, not assumed. Then mark it `[x]`.
- Commit under the rules in AGENTS.md. Keep step and phase numbers out of commits and pull requests.
- Add a progress log line.

**Stopping midway:** log what is done, what is half done, the next action, and anything tried that failed.

**Stop and ask the user** before: signing in to accounts, spending on evals, merging to main, deleting data, going against a decision in section 3, or continuing after the same step fails three times.

## 10. Progress log

Newest first. One entry per session: date, account, steps, result, next action.

- 2026-12-27 (Claude): CI runs on the fork (PR 2). Workflow doc and fake usage override done. On Windows 5 tests in `ProviderRegistry.test.ts` fail with or without local changes and pass in CI. Next: steps 0.3 and 0.4.
- 2026-12-27 (Claude): Sidebar accounts (PR 3, CI green) and the history budget done. On Windows 7 tests in `ProviderTurnStartService.test.ts` also fail without local changes. PR 2 waits only on a macOS runner for the mobile job. 3.2 done too; 3.3 and 3.5 spend quota and wait for approval. Next: phase 2. Steps 0.3 (desktop), 0.4, 0.6, 0.7 still open.
- 2026-12-28 (Claude): Agents can read and write the context space and are briefed automatically. Not yet seen with a real model: that and the eval cases (4.7) spend quota. Next: 4.5 and 4.6, the Context tab.
- 2026-12-28 (Claude): Context tab built and tried in a headless browser. Phase 4 is done apart from 4.7. Next: phase 5, the Hand over button.
- 2026-12-28 (Claude): Manual Hand over built and tried against the Replay provider, including stopping a running turn. Steps that need the user or spend quota are GitHub issues 8 to 11. Next: the rest of phase 5, then 2.4, 2.5 and phase 6 with fake usage.
- 2026-12-28 (Claude): Automatic hand over at 5% built behind a setting that is off by default. Unit tested only. Next: the 20% and 10% notices (6.2).
- 2026-12-29 (Claude): Usage warnings done, checked in a browser with fake usage. Next: finish hand over (queued messages, thread menu, agent tool).
- 2026-12-29 (Claude): Agents can hand over when told. Left in phase 5: messages already queued, thread menu entry, timeline row. Next: account setup steps (2.4, 2.5), then team mode.
- 2026-12-27 (Claude): PRs 2, 3 and 4 merged. Account default models added. Spike 0.7 partly answered: a Codex shadow home on G: needs Windows Developer Mode, because it links files and folders back to C:. Accounts Codex 2 to 4 are configured in the dev app and wait for that and for sign in. Next: phase 4, context space.
- 2026-12-27: Plan written. Next: step 0.1.
