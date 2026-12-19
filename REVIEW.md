# Review rules (RunSmart web)

How many AI reviews a PR needs: Agentic OS `GLOBAL-WORKFLOWS.md` section 7b.
This file says what a review must look for.

## Blockers (must be fixed before merge)

- A bug or a regression in behavior that worked before.
- A security hole: auth bypass, missing RLS, a leaked secret or service key.
- Anything that can lose, leak or mix up user data (runs, plans, Garmin data, health info).
- Red CI, or `scripts/check.sh` not run or not passing.
- Scope creep: changes the PR description does not explain.

RunSmart-specific blockers:

- An API route change that only `tsc --noEmit` checked: `app/api/**` is covered
  by `npm run type-check` alone (see `tasks/lessons.md`).
- Garmin, Supabase auth or mobile deep-link changes without an end-to-end check
  of the whole flow, or a scheduled job that errors instead of skipping.
- Coaching or plan output that could push a runner past a safe load, or a UI
  change with no mobile viewport check.

## Evidence

Every finding names `v0/path/to/file.ts:line` and what goes wrong, with an input
or step that shows it. No file:line evidence, no blocker.

## Nits
At most five nits per review, clearly marked as nits. They never block a merge.
