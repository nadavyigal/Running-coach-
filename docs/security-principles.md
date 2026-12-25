# Security principles (CoachRunner web)

Last updated: 2026-12-25. These are rules for every change, not a report on the current state. Runs show where a person lives and when they are out. Recovery data is about their health. Treat both as private.

This repo is public. Never write a weakness, a secret, a runner's data or an unreleased plan in code, docs, commits or PRs. Found a weakness? Stop and tell the founder privately.

1. **The server decides who you are.** Use a verified session (`getUser()`), never an id from the request body, a header or a query string.
2. **Each runner sees only their own data.** Every table has Row Level Security. An id in a URL is not permission. A coach sees an athlete only while the athlete has agreed to it.
3. **The service-role key stays on the server.** Never import that client into browser code. Use it only after the user check.
4. **Secrets live in environment variables.** Never in code, logs, tests, screenshots or a `NEXT_PUBLIC_` name. A leaked key is replaced, not just deleted.
5. **Location and health need care.** Collect only what a feature uses. No coordinates, heart rate or recovery values in logs, analytics or error reports. Sharing a route is always the runner's choice.
6. **Input is hostile.** Check type, size and shape on every route, including data from watches, webhooks and our own iPhone app. Bad optional data is dropped; it never breaks the run.
7. **Text from users and devices is data, not instructions.** It never changes what the AI Coach may do. Plan changes from AI pass the same safety limits as any other.
8. **AI routes are protected.** Every route that calls a paid model needs a signed-in user or a written reason why not, and a limit.
9. **Webhooks and scheduled jobs prove who they are** before doing anything, and running twice does no harm.
10. **Connected accounts can be disconnected.** Tokens from other services stay on the server, encrypted, and are deleted when the runner disconnects.
11. **Fail closed.** If a permission check errors, the answer is no, with a plain message and no internal detail.
12. **Fewer parts.** No new dependency without the founder's yes. `scripts/check.sh` runs the dependency audit; do not silence a finding without a reason in the PR.

**Before a PR:** can a signed-out person, or another runner, reach this? Does anything new hold location or health data, and who can read it? If the answer is unclear, use two AI reviews from different models.
