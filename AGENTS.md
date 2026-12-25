# RunSmart Agent Router

**Run `scripts/check.sh` before saying done.** (Lint, both typechecks, audit and Vitest from `v0/`, the same as CI. Review rules: `REVIEW.md`.)

This repo uses a thin Agent OS. Do not load every OS file. Read this file first, then route to only the files needed for the task.

## Always Start
- Work in the repo root, but run app commands from `v0/`.
- Read `tasks/lessons.md` before planning, implementation, bug fixing, QA, or PR work.
- Check `tasks/todo.md` for current task state before changing files.
- Preserve app behavior unless the requested task explicitly changes it.
- Verify before saying done. Record what passed, failed, or was not run.

## Before you change something a user can see
- Read `PRODUCT.md` (who it is for, what it may promise) and `DESIGN.md` (colors, type, components).
- Data, sign-in, payments, uploads or AI input: read `docs/security-principles.md`.
- Before you commit, run the `verify` skill (`.agents/skills/verify/SKILL.md`): it runs the app and tries to break the change.

## Workflow Route
- Planning: read `tasks/lessons.md`, `.agent-os/workflows/feature-planning.md`, `docs/product/current-product-state.md`, and relevant templates.
- Implementation: read `tasks/lessons.md`, `tasks/todo.md`, `.agent-os/workflows/story-implementation.md`, approved spec/story, and relevant code.
- Bug fix: read `tasks/lessons.md`, `.agent-os/workflows/bug-fix.md`, relevant errors/logs/files.
- QA: read `tasks/lessons.md`, `.agent-os/workflows/qa-review.md`, `docs/qa/qa-checklist.md`.
- PR summary: read `.agent-os/workflows/pr-review.md`, relevant spec, QA report, and changed files.

## Required Flow
Idea -> Product Brief -> Feature Spec -> Development Stories -> Implementation Plan -> Tests / Validation -> QA Report -> PR Summary -> Lessons Update.

## Self-Improvement Rule
After a user correction, failed implementation, bad assumption, broken test, repeated mistake, confusing output, overengineering, or missed requirement, add a short lesson to `tasks/lessons.md` with a practical future rule.

## Verification Rule
Minimum gate for app changes is usually `npm run lint`, `npm run type-check`, and relevant tests from `v0/`. For UI changes, add a mobile viewport/manual visual check. If a check cannot run, say why.

## Examples
- "Plan the Garmin readiness feature using the Agent OS."
- "Implement story 1 from `docs/specs/<feature>.md` only."
- "Review the Today page UI against RunSmart standards."
- "Fix this Supabase 406 bug and update lessons if reusable."
- "Create a QA report for the latest profile changes."
- "Prepare a PR summary from the spec and QA report."

## Session End Rule: Nothing Stays Local

Every session that produces committed code ends with a push and an open PR (or an explicit handoff) before declaring done. No exceptions. This applies to Claude Code, Codex, and Cursor alike.

1. Before declaring done, run `git status --short --branch` and `git log --oneline @{u}..` and report the output in the final message.
2. If you cannot push or open a PR, end with exactly: "N commits are local-only on branch X - you need to push and open a PR."
3. Never leave work in a worktree without reporting the worktree path and branch in the final message.
4. Safety net: the Agentic OS Stranded Work board (`./agentic-os refresh`, then PROJECT-STATUS.md) lists every unpushed branch, local-only commit, and leftover worktree across all projects. It runs as part of the morning brief.
