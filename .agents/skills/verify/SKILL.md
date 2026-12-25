---
name: verify
description: Check a CoachRunner web change by running the app at phone size and trying to break the changed flow. Use before committing or shipping anything a user can see or an API route returns. Not for docs or test-only changes.
---

# Verify (CoachRunner web)

`scripts/check.sh` proves the code compiles and the tests pass. This proves the change works.

## 1. Pick the size
- **Small** (copy, one component, one style): the changed screen only, at phone size.
- **Normal** (a flow, a route, shared code): the changed flow end to end, then step 3.
- Already verified this session and nothing relevant changed since? Say so and stop.

## 2. Run it
From the root of a checkout with **no env file**, such as a fresh worktree. Next.js loads every key in `.env.local`, so a made-up test there would reach live services. The second line stops you if one exists. Needs `v0/node_modules` (`npm ci` in `v0/`).

```bash
cd v0 &&
! ls .env .env.local .env.development .env.development.local 2>/dev/null &&
NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co NEXT_PUBLIC_SUPABASE_ANON_KEY=placeholder-anon-key PORT=3110 npm run dev
```

Without those two values every screen shows "Application Error", because the browser client needs them. With the placeholders, runner data lives in the browser (IndexedDB); sign-in, sync and AI coach replies do not work. Report those as not checked. Use a real backend only if the founder names a test project for it.

- Use the built-in browser with the mobile preset. This is a phone app; desktop is second.
- App: `/` (`/landing` redirects there). The first open compiles for about 20 seconds. Coach invite: `/join/DANA23` (a code of the right shape), `/join/TEST` (the invalid-code screen). Also `/privacy` and `/support`.
- A fresh browser starts at onboarding. Finish it once to reach Today, Plan, Record and Profile.
- Existing browser tests: `PLAYWRIGHT_PORT=3110 npx playwright test <spec> --project="Mobile Chrome"`

## 3. Try to break it
Pick what fits the change:
- Reload in the middle of onboarding or a run. Nothing recorded may be lost.
- Empty states: no plan, no runs, location denied, offline.
- Odd runs: zero distance, a very long run, a missing heart rate, a non-numeric run id (iOS sends UUIDs).
- API route: no session, another runner's id, a malformed body. Without a backend, prove these with route tests and a faked database. Expect 401, 403, 404 or 400, never a 500 or another runner's data.
- Plan or coaching output: never more load after pain, poor recovery or a missed week.

## 4. Report
Say what you opened, what you did and what it showed, with a phone-size screenshot of the changed screen. Name what you could not check (sync, live AI, Garmin) and why. If it did not start, give the error. Stop the server you started.

Never test against the live site or live database with made-up data.
