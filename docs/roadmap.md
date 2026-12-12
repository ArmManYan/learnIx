# LearnIx roadmap — LX-7 onwards

**Status: planned, nothing below is started.** This picks up after LX-6 (the
preview exam UI). LX-2, LX-3, LX-5 and LX-6 are done and described in their own
docs; nothing in this plan rewrites them. The domain code in `src/attempt` and
`src/authoring`, the schema invariants and the hand-authored migrations stay
exactly as they are and gain callers, not replacements.

The goal is a product a stranger can open, use and understand in five minutes,
backed by the engineering that already exists — and a repository a reviewer can
read, run with one command and trust because CI is green.

## How to read this

- Every ticket is one reviewable PR (occasionally two). Effort: **S** ≈ 1–2
  days, **M** ≈ a week, **L** > a week.
- Each ticket lists what it **needs** first. Within a phase, tickets without a
  dependency between them can go in any order.
- "Done" means: the acceptance criteria hold, tests for it exist **and ran in
  CI**, and the README or a doc says how to use it.
- Schema changes are hand-written SQL migrations, as ADR-0001 requires, and
  `pnpm db:drift` must be clean.
- Any new personal-data field gets a line in the privacy register (design doc
  §DoD) saying why it exists.

## Phase overview

| Phase | Theme | Outcome | Tickets |
|---|---|---|---|
| 0 | Foundation | Toolchain, Next.js shell, CI, one-command Docker | LX-7 – LX-10 |
| 1 | Accounts and real API | Sign-in; the browser talks to Postgres through `src/attempt` | LX-11 – LX-14 |
| 2 | Exam UI rebuilt | Modern design system, landing, exam, results, i18n | LX-15 – LX-20 |
| 3 | Practice engine | Topic practice, mistake notebook, spaced repetition, adaptive | LX-21 – LX-26 |
| 4 | Progress and motivation | Dashboard, predicted score, streaks, study plan | LX-27 – LX-31 |
| 5 | Content tooling | Admin review UI, item statistics, import, KaTeX, images | LX-32 – LX-36 |
| 6 | AI | Explain-my-answer, authoring assistant, duplicate finder | LX-37 – LX-39 |
| 7 | UX polish | PWA/offline, command palette, accessibility options, share card | LX-40 – LX-43 |
| 8 | Ops and showcase | Observability, rate limits, audit log, load test, live demo | LX-44 – LX-49 |
| 9 | Later | Teacher classes, parent reports | LX-50 – LX-51 |

The first portfolio-ready milestone is **end of phase 2** (a deployed, signed-in,
real-database exam). Everything after makes it better; nothing after is needed
for it to be shown.

---

## Phase 0 — Foundation

### LX-7 Toolchain and repo hygiene · S
Nothing in this repository has ever been run on the development machine.
- Install Node 22, pnpm and Docker Desktop; `pnpm install` produces a committed
  lockfile.
- Run the existing suite (`pnpm typecheck`, `pnpm test`) and fix whatever it
  finds **before** adding anything — those fixes are their own commits.
- ESLint (flat config) + Prettier, `.editorconfig`, `pnpm lint`, `pnpm format`.
- `.gitattributes` with `* text=auto eol=lf` so Windows checkouts do not
  rewrite the Armenian data files.

**Done when:** a clean clone passes `pnpm i && pnpm db:up && pnpm db:migrate &&
pnpm db:seed && pnpm test` locally.

### LX-8 CI · S · needs LX-7
- GitHub Actions: lint, typecheck, unit tests, integration tests against a
  `postgres:16` service container, and `prisma migrate diff` drift check.
- Dependabot (weekly, grouped minor/patch).
- CI badge in the README.

### LX-9 Next.js application shell · M · needs LX-7
- Next.js (App Router) at the repo root with routes under `src/app/` — the
  domain modules in `src/attempt` and `src/authoring` stay where they are and
  are imported, not moved.
- Tailwind CSS + shadcn/ui; design tokens carried over from `web/styles.css`
  (the palette, 44 px tap targets, safe-area insets).
- One shared Prisma client (`src/lib/db.ts`); `/api/health` that checks the DB.
- `web/` and `scripts/dev-server.mjs` keep working until LX-20 replaces them.
  **They are not deleted without an explicit decision.**

### LX-10 One-command Docker · S · needs LX-9
- `Dockerfile` (multi-stage, standalone Next.js output).
- `docker compose up` starts app + Postgres, runs migrations and seeds demo
  data. The existing `db:up` workflow keeps working.
- `.env.example` documents every variable.

---

## Phase 1 — Accounts and the real API

### LX-11 Accounts and sessions · M · needs LX-9
- New `user_account` table, 1:1 with the existing `student` row, which stays an
  opaque join point as its schema comment intends:
  `id, student_id, email (unique, citext), password_hash, display_name,
  birth_year_month, preferred_locale, role (student|author|reviewer|admin),
  created_at, deleted_at`.
- Auth.js v5: email + password (Argon2id via `@node-rs/argon2`) and an email
  magic link (the design doc's preferred method). Database sessions,
  `httpOnly` + `SameSite=Lax` cookies.
- Server-side validation with Zod; duplicate email returns the same response as
  success (no account enumeration).
- Sign up, sign in, sign out, forgot password, **delete my account** (design doc
  marks deletion MVP because users are minors).
- Rate limit on auth endpoints (LX-45 generalises it).

**Open decision:** the age-of-consent threshold (design doc R12). Built as one
config value; the default is chosen by you, not by the code.

### LX-12 Attempt API over `src/attempt` · M · needs LX-11
- Route handlers with the **same URLs and shapes as `dev-server.mjs`**, so the
  existing client works unchanged against them: start, get, save answer,
  flag, submit, results.
- Every handler checks the attempt belongs to the signed-in student — the
  ownership gap LX-5 and LX-6 both flag as open.
- `sweepExpired` runs on a schedule (cron route or a small worker).

### LX-13 Demo content that is honestly approved · S · needs LX-11
The 240 English items are drafts and the engine rightly refuses drafts.
- A `pnpm demo:seed` that creates two demo authors and pushes the English bank
  through the real submit → review → approve path, so the demo data satisfies
  every invariant instead of bypassing it.
- Clearly marked as demo content, never run against production.

### LX-14 Anonymous start, claim on sign-up · S · needs LX-12
Design doc §9: offer the exam before the account. An attempt may start without a
student and is claimed when the pupil signs up to see results.

---

## Phase 2 — The exam UI, rebuilt

Keeps every decision documented in `docs/lx6-student-ui.md` (sticky clock and
bottom bar, status sheet, three-state results, nothing hover-only) and moves it
to the new stack.

### LX-15 Design system · M · needs LX-9
Typography that renders Armenian well (Noto Sans Armenian / Inter pairing),
colour tokens with light and dark themes, spacing scale, motion rules
(`prefers-reduced-motion` respected), component set: button, card, sheet,
dialog, toast, progress ring, skeleton. A `/design` page showing all of it.

### LX-16 Internationalisation · S · needs LX-15
`next-intl`, message files `hy`, `en`, `ru`; Armenian is the default.
Language switch saved to `user_account.preferred_locale`. Plural rules and
date formats per locale. Test: switching locale changes UI text and persists.

### LX-17 Landing and onboarding · M · needs LX-15
Landing page (what it is, choose a subject, start without an account), sign-in
and sign-up screens, a 3-step onboarding (subject, exam date, daily goal).

### LX-18 Exam runner · M · needs LX-12, LX-15
The LX-6 runner rebuilt: server-anchored countdown (reuse `countdown.ts`),
per-answer autosave with a visible "saved" state, flags, question grid sheet,
keyboard shortcuts (1–4, F, ←/→), submit confirmation listing unanswered and
flagged questions, resume after reload or phone lock.

### LX-19 Results · M · needs LX-18
Score ring, correct / wrong / unanswered tally, per-topic breakdown weakest
first (bar chart), per-item review with key and explanation, "practise these
topics" call to action (wired up in LX-21).

### LX-20 End-to-end tests and retirement of the preview · S · needs LX-18, LX-19
Playwright: sign up → start → answer → reload mid-exam → submit → results, on a
phone viewport and a desktop one, plus an axe accessibility check per page. Runs
in CI. **Then** propose removing `web/` and `dev-server.mjs` — removal is a
separate, explicitly approved commit.

---

## Phase 3 — Practice engine

### LX-21 Practice by topic · S · needs LX-12
Pick subject → strand → topic → 10 approved questions. Uses the topic tree and
difficulty that already exist; no blueprint required. New `practice_session`
and `practice_answer` tables, separate from `attempt` so exam analytics stay clean.

### LX-22 Instant-feedback mode · S · needs LX-21
Key and explanation shown after each answer. The key is only ever sent after
the answer is stored server-side, never in the question payload.

### LX-23 Mistake notebook · S · needs LX-21
Every wrongly answered item, from exams and practice, lands in a per-student
notebook; "retry my mistakes" builds a session from it; an item leaves after
being answered correctly twice in a row.

### LX-24 Spaced repetition · M · needs LX-23
`review_schedule (student_id, item_id, due_at, interval_days, ease, reps,
lapses)`. Scheduler is a **pure function** in `src/practice/scheduler.ts`
(SM-2 first, FSRS as a later swap behind the same interface) with thorough unit
tests. "Due today" count on the home screen.

### LX-25 Adaptive difficulty · M · needs LX-21
Elo-style ratings: one per student × topic, one per item, updated after every
answer. Practice picks items near the student's rating. Item ratings also feed
LX-33. Pure functions, unit tested.

### LX-26 Full mock exam · S · needs LX-18
A full paper from an active blueprint through the existing generator, with a
"real conditions" toggle (no pause, no feedback until the end). Resolves, or
explicitly records, LX-5's open question about the fourth attempt.

---

## Phase 4 — Progress and motivation

No leaderboards and no ranking against other pupils (design doc §3: users are
minors under exam stress). Every goal here is personal.

### LX-27 Dashboard · M · needs LX-19, LX-21
Score trend across attempts, topic mastery heatmap, questions answered, time
studied, due reviews, exam countdown (next December/June session).

### LX-28 Predicted exam score · M · needs LX-25, LX-27
Per-topic mastery weighted by the blueprint's point distribution → predicted
score with a range, and the honest label "not enough data yet" until there is.
Method written up in a short doc.

### LX-29 Streaks and daily goal · S · needs LX-21
Daily question target set in onboarding, streak counter with one "freeze" a
week, gentle copy rather than guilt.

### LX-30 Study plan · M · needs LX-27
Given exam date and weak topics, a weekly plan of practice sessions and mocks,
adjusting as mastery changes.

### LX-31 Achievements · S · needs LX-27
Personal milestones (first mock, a topic mastered, a 7-day streak). Defined in
code as a registry, evaluated on events, never compared between pupils.

---

## Phase 5 — Content tooling

This phase puts a face on the strongest part of the backend.

### LX-32 Admin review dashboard · M · needs LX-11 (roles)
Web UI over `src/authoring`: review queue (the `item_review_queue` view), item
view with automated preflight findings, checklist, approve / reject with reason
codes, rejection-reason chart from `item_rejection_reason_stats`. The database
still refuses self-review; the UI just explains the refusal.

### LX-33 Item statistics · M · needs enough attempts
Classical test theory per item: p-value (difficulty), point-biserial
(discrimination), distractor choice rates. Flags items that misbehave and sends
them back to review. Nightly job, results in an `item_stats` table.

### LX-34 Bulk import · M · needs LX-32
Upload a spreadsheet → row-by-row validation preview using the existing
`src/authoring/input.ts` → import as drafts.

### LX-35 Maths rendering · S · needs LX-18
KaTeX in stems, options and explanations, server-rendered. Unblocks maths and
physics content.

### LX-36 Images in questions · M · needs LX-35
Uploads to Cloudflare R2 (or MinIO locally via Docker), alt text required by
validation, responsive delivery.

---

## Phase 6 — AI

The privacy boundary for all three: **only question content and the pupil's
chosen option are ever sent to the model — no name, email or identifier.**
Provider and model are environment variables; the feature switches off cleanly
when no key is set.

### LX-37 "Explain my answer" · M · needs LX-19
After submission (never during an exam), the pupil can ask why their answer was
wrong, in their UI language. Grounded in the item's own key and explanation,
cached per item × chosen option so the same question is paid for once, rate
limited per student.

### LX-38 Authoring assistant · M · needs LX-32
Suggests distractors and runs the review checklist as a pre-check on drafts.
Its output is a draft suggestion; the human second-reviewer rule is unchanged.

### LX-39 Near-duplicate finder · M · needs LX-32
Embeddings stored with pgvector (compose image moves to `pgvector/pgvector:pg16`);
the review page shows the closest existing items so duplicates are caught at
review.

---

## Phase 7 — UX polish

### LX-40 Installable, offline-capable app · M · needs LX-21
PWA manifest and service worker; download a practice set, answer offline, sync
when back online (answers queued with idempotent writes).

### LX-41 Command palette and shortcuts help · S · needs LX-15
⌘K / Ctrl+K to jump to any subject, topic or page; `?` shows every shortcut.

### LX-42 Accessibility options · S · needs LX-15
Font size, dyslexia-friendly font, high-contrast theme, all saved per account.

### LX-43 Share card · S · needs LX-19
Generated image of a result or streak, with no personal data, for sharing.

---

## Phase 8 — Ops and showcase

### LX-44 Observability · S · needs LX-9
Sentry for errors, structured logs with request IDs, timings for generation and
scoring.

### LX-45 Rate limiting and abuse controls · S · needs LX-11
Per-IP and per-account limits on auth, answer saves and AI endpoints.

### LX-46 Audit log · S · needs LX-32
Append-only record of admin and reviewer actions.

### LX-47 API documentation · S · needs LX-12
OpenAPI generated from the Zod schemas, served at `/api/docs`.

### LX-48 Load test · S · needs LX-12
k6 script: 300 concurrent pupils in exam season (design doc's own estimate),
results and the hardware they ran on recorded in the README.

### LX-49 Live demo and README · M · needs end of phase 2
Deploy (Vercel + Neon, or a single VPS running the compose file), demo account,
a new README front page: what it is, screenshots/GIF, live link, architecture
diagram, "why the database enforces the rules", one-command run. The current
README moves to `docs/` as the engineering reference.

---

## Phase 9 — Later

### LX-50 Teacher classes · L
Create a class, invite pupils, assign a mock, see the class's weak topics. The
B2B path the design doc names.

### LX-51 Parent progress report · M
Weekly summary to a parent **only with the pupil's explicit consent**, which the
pupil can withdraw. Needs the privacy decision the design doc marks [LEGAL].

---

## Decisions that are yours, not the code's

| # | Question | Blocks |
|---|---|---|
| D1 | Age-of-digital-consent threshold and whether under-threshold sign-up is blocked or needs parental consent | LX-11 |
| D2 | Hosting for the live demo (Vercel + Neon free tiers, or a VPS) | LX-49 |
| D3 | AI provider and monthly budget cap | LX-37 |
| D4 | What a fourth attempt does when a pupil has seen every item (LX-5 open question) | LX-26 |
| D5 | Removing `web/` and `dev-server.mjs` once LX-20 passes | LX-20 |
| D6 | Whether the magic link needs a real email provider for the demo (Resend free tier) or logs links to the console | LX-11 |
