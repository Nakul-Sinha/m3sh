# Agent workflow

How long-running work on m3sh is split, checked and handed over. The work itself and its order live in [plan.md](../../plan.md).

## Starting a session

1. Read [AGENTS.md](../../AGENTS.md), then the plan, then its latest progress log entry.
2. Load the local toolchain: `. .\scripts\dev-env.ps1` or `. scripts/dev-env.sh`.
3. Check `git status` and free disk space. Stop if C: has less than 10 GB free.
4. Take the first unchecked step whose dependencies are met and mark it `[~]` with the account working on it.

## Ownership

- One branch per phase, stacked on the branch it depends on until that one is merged. Parallel steps use their own worktree next to this checkout.
- One step has one owner, and only the owner edits its files.
- These shared files have one owner at a time: `orchestrationV2.ts`, `settings.ts`, `rpc.ts`, `Orchestrator.ts`, `ProviderTurnStartService.ts`, `Sidebar.tsx`, `ChatComposer.tsx`, `Migrations.ts`.
- Read the matching page in `docs/internals/` before changing an area.
- If a finding contradicts the plan, change the plan first, then the code.

## Verification

- While working: `vp test run <files>` and `vp run typecheck` for the affected packages.
- Before a push: `vp run check:changed`.
- After a push: every CI job on the pull request passes.
- User-visible changes get one pass through the running app.
- A step is `[x]` only after its check ran and its output was read.

## Handoff

- Commit under the rules in AGENTS.md. Keep step and phase numbers out of commits and pull requests.
- Add a progress log line: date, account, what finished, what is half done, the next action, and anything tried that failed.

## Ask first

Signing in to accounts, spending on evals, merging to main, deleting data, going against a settled decision, or continuing after the same step failed three times.
