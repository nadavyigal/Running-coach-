@AGENTS.md

# Claude Code only

- Use plan mode for non-trivial work.
- Keep `tasks/todo.md` current while working.
- Work in small, verified steps and complete one story before starting another.

## Second Brain (Builder OS vault)

Vault: `/Users/nadavyigal/Developer/Nadav Builder OS`. Product context, past decisions and lessons live there, not in this repo. Added 2026-12-09: in the 60 days before, no session opened it.

- **Before planning** a feature, release, pricing or strategy change: read `02-Products/RunSmart/RunSmart Brain Map.md` (short, regenerated daily), then `grep -ril "<topic>"` the vault and open only the matching notes. Do not read `wiki-index.md` whole (about 14k tokens).
- **After** a release, a durable decision or a lesson: add one dated line to `02-Products/RunSmart/RunSmart.md` under Current State, and one entry to `wiki-log.md`. The vault is backed up nightly; do not commit it from this repo.
- Skip the vault for small fixes, copy edits and test-only work.
