# CoachRunner: coach to first athlete in 60 seconds

Date: 2026-12-24. Status: web part built on `feat/coach-60s-onboarding`; iOS and database parts are proposals.

## Goal

A running coach opens one page on a phone and sends a ready WhatsApp invite in under 60 seconds. The same page tells them who joined and what to do next.

The 60 seconds covers **sending** the invite. Joining takes the runner longer: install, sign up, answer the running questions, enter the code.

## What existed before

There was no web coach dashboard. `/coach` returned 404. The web had one coach page, `/join/<CODE>`, which the runner opens. Everything else was in the iPhone app.

| Step | Before | Where |
|---|---|---|
| Become a coach | Added by hand in the database | Founder |
| Get a code | Coach needs a club first; Profile > Coaching, or the Athletes tab | iPhone |
| Send the invite | Share sheet, English text | iPhone |
| Runner joins | Link opens a web page, runner installs the app and enters the code | Web, then iPhone |
| See the runner | Athletes tab | iPhone |
| Set and review a run | Athletes > runner > day > Add workout | iPhone |

Read-only production counts on 2026-12-24: 5 coach accounts, 3 with a club, 2 with an active athlete. **2 of 5 coaches had no club, so they had no code to send.**

## Friction points

| # | Problem | Effect | Answer |
|---|---|---|---|
| F1 | A coach on the web finds a 404 | Dead end | `/coach` (web, now) |
| F2 | No club means no code, and nothing says so | Dead end | One-tap setup (web, now); same on iOS later |
| F3 | The invite text is English only, with no steps | Coach writes their own Hebrew message | Ready Hebrew or English message (web, now) |
| F4 | Coaches who use Sign in with Apple cannot sign in on the web | Any sign-in wall blocks them | Paste a code; no sign-in needed (web, now) |
| F5 | The runner page asked for copy, then install, then find the code screen | Runner loses the code | One button copies the code and opens the App Store (web, now) |
| F6 | An Android runner gets no warning | Wasted invite | Message and join page say iPhone only (web, now) |
| F7 | The invite link opens Safari even when the app is installed | Extra steps | Smart App Banner now; link association change below |
| F8 | After joining, it is unclear where the first run is set | Coach waits | Next step shown under the roster (web, now) |
| F9 | A new coach must wait for a manual database entry | Slows inviting 5 to 10 coaches | Proposal D1 |

## Shipping on the web now

**`/coach`** (Hebrew, phone first, not indexed by search engines)

1. No sign-in: paste a code or invite link, get the message, tap WhatsApp.
2. Email sign-in (optional): the code and roster load by themselves.
3. No club: one button creates an individual club and shows its code.

States: loading, signed out, wrong password, server unavailable with retry, not a coach (support address), no club, group plan missing its settings, empty roster, roster. A failed roster read is never shown as "no runners", and the code stays usable.

**`/join/<CODE>`**: one button copies the code and opens the App Store; iPhone and iOS 17 noted; shorter steps that start from "Join a coach" on the app's first screen.

**Setting and reviewing the first run stays in the iPhone app.** The page says exactly where.

### Architecture

```
/coach (client) -- GET  /api/coach/overview --> coach_profiles, coach_groups (row-level security)
                                                coach_list_athletes, get_or_create_group_invite
                -- POST /api/coach/setup    --> create_coach_group (only when the coach has no club)
```

- Both routes run as the signed-in user. The service role is not used, so existing database rules decide what a coach sees.
- Responses are `no-store`. The page and the join page load no analytics.
- Only database functions already live in production are called. **This branch has no migration.** The `coach_groups` SQL was applied on 2026-12-09 from the iOS repo; its copy for this repo is still in open PR #217.
- The message is built in the browser. Nothing is sent until the coach picks a chat in WhatsApp.
- Sign-out also clears split session cookies (`sb-<ref>-auth-token.0`, `.1`), which it used to leave behind.

Known limit: two setup requests at the same moment (for example two open tabs) could create two clubs. The button is disabled while it works. A full fix needs a database constraint (D2).

## iOS follow-ups, after 1.3.3

In order of value:

1. Hebrew share text matching the web message.
2. One-tap individual setup for a coach without a club.
3. An "Invite" button in the empty Athletes list when a club already exists.
4. Hebrew coach and join screens.
5. A link to `/coach` for coaches who prefer to invite from a computer.

## Proposals that need a decision

**P1. Open invite links in the app.** The live Apple association file has no `/join/*` entry, so links always open Safari. The app has handled these links since 1.2.6.

- Change: add `/join/*` to the `components` list in both `v0/app/.well-known/apple-app-site-association/route.ts` and `v0/public/.well-known/apple-app-site-association`, and update `association.test.ts`, which currently asserts it is absent.
- Not in this branch: `REVIEW.md` requires an end-to-end device check for deep-link changes.
- Device check: deploy, reinstall the app, tap a `/join/<CODE>` link in WhatsApp, confirm the code screen opens with the code filled in. Then repeat on a phone without the app and confirm the web page opens.

**D1. Coach self sign-up (database, not applied).** The parked `coach_self_signup` work would let a coach create their own profile. It needs a review of who may become a coach before release.

**D2. One default club per coach (database, not applied).** A function such as `ensure_default_coach_group()` that takes a per-coach lock, returns the existing club, or creates one.

**D3. Measurement.** Count "message opened", "code entered" and "first run set". Without it we cannot show that 60 seconds is met. It needs a privacy decision, because the coach pages load no analytics today.

**Later: set a workout from the web.** Larger work: it needs the plan rules the iPhone app uses.

## How to test

1. On an iPhone, open `/coach`, paste a real code, tap WhatsApp, send it to yourself.
2. Open that link. Check the code, tap the main button, confirm the App Store opens and the code pastes.
3. Sign in on `/coach` with an email coach account. Check the code matches the app.
4. Join with a second account. Refresh `/coach` and find the runner.
5. In the app, open Athletes, the runner, a day, then Add workout.

Automated: `app/api/coach/coach-routes.test.ts`, `app/coach/coach-invite-screen.test.tsx`, `lib/coach-invite*.test.ts`.
