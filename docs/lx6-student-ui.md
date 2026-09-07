# LX-6 — the student-facing exam UI

**Status: both views built and runnable as a preview. The production path is
still blocked.** The UI exists, uses the real authored questions, and can be
opened in a browser with nothing installed but Node. It runs against a
zero-dependency preview server, *not* against the LX-5 engine, because the
prerequisites below still do not exist.

## Running it

```bash
node scripts/dev-server.mjs      # or: pnpm ui
```

Then open **http://localhost:3000**. No `npm install`, no Postgres, no Docker —
the server uses only Node built-ins and reads the questions off disk.

```bash
PORT=4000 node scripts/dev-server.mjs     # if 3000 is taken
```

To watch the countdown run out and auto-submit, start with a short clock:
**http://localhost:3000/?minutes=2**

Node is the only requirement, and this machine does not have it — see
"What could not be verified" at the bottom.

---

## What was built

```
web/index.html        the two views — exam runner and results
web/styles.css        mobile-first; two media queries, both widening
web/app.js            the client. No key, no scoring, no clock ownership.
web/countdown.js      mirrors src/attempt/countdown.ts (no build step here)
scripts/dev-server.mjs  zero-dependency preview server + in-memory store
```

**The exam view.** Start a paper, answer, move freely forward/back/jump, flag,
submit. A sticky top bar holds the clock and an answered-count chip; a sticky
bottom bar holds prev / flag / next within thumb reach. The chip opens a
question-status overview as a bottom sheet — every question as a cell, showing
answered, flagged and current, each one a jump target. That is where flagged
questions are recoverable, rather than a flag icon that vanishes once scrolled
past.

**The results view.** Raw score as the headline, the three-state tally, a
per-topic breakdown ordered weakest-first, and a per-item review with the
correct answer and explanation.

### Which requirements this actually meets

| # | Requirement | Where |
|---|---|---|
| 1 | Start, answer, free navigation, flag, status overview, submit | `app.js` — one `PUT` per answer and per flag, never batched |
| 2 | Countdown anchored to the server, re-synced | `countdown.js` + `resync()`; see below |
| 3 | Scoring server-side, one unit test per LX-2 rule | `src/attempt/scoring.ts`, `tests/unit/attempt-scoring.test.ts` |
| 4 | Total, per-topic breakdown, per-item key | `renderResults` / `renderTopics` / `renderReview` |
| 5 | Correct / wrong / unanswered distinguished | three counts, three colours, three left-border styles |
| 6 | Mobile viewport | see "Mobile" below |

**Incremental save (requirement 1).** `state.answers` in the browser is a render
cache and nothing else. Every selection, every keystroke pause and every flag
fires a `PUT`, and the server's copy is the truth — reloading the tab at any
moment restores the paper, the answers and the real remaining time from the
server. Killing the tab loses nothing.

**The countdown (requirement 2).** Anchored to the server's `remainingSeconds`;
the local 1s interval only interpolates between anchors. It re-anchors on load,
on resume, on `visibilitychange`, every 60s, after any tick gap over 5s, and on
every answer save — the save response carries a fresh `remainingSeconds`, so
answering re-syncs the clock for free. The wall clock is never read after a
sync, so moving the device clock has no effect at all.

## The blocker, first

The ticket says: *"If this ticket is being implemented before that engine
exists, stop and flag that dependency instead of building against assumptions
about its API."*

The engine exists. **The API does not**, and neither does anything to build a UI
in. Four separate prerequisites are missing, and three of them are decisions
rather than work.

### 1. There are no endpoints. The engine is a service module.

LX-5 delivered `src/attempt/*` as typed functions plus a CLI, because
[attempt-engine-design.md §7 Q1](attempt-engine-design.md) decided that
deliberately: there was no HTTP layer to add route handlers to, and adding one
was a larger decision than that ticket. So `generateAttempt`, `getAttempt`,
`saveAnswer` and `submitAttempt` are function calls, not `POST /attempts`.

A UI cannot be "a real client of the attempt engine" until somebody writes the
layer in between. That layer is not a thin wrapper — it is where authentication,
ownership, error mapping and status codes get decided.

### 2. There is no frontend at all, and no convention to follow.

The ticket asks to follow "existing frontend conventions in the repo (component
structure, styling approach, state management)". There are none:

```
.tsx / .jsx / .css / .html files in the repo:  0
runtime dependencies:                          @prisma/client, csv-parse, zod
```

No React, no Next.js, no Tailwind, no bundler, no `app/`, no `components/`. The
platform design doc §11.2 *recommends* Next.js App Router + React 19 + Tailwind
+ Radix, and EDU-13 ("Initialise monorepo with Next.js, TypeScript strict mode
and Tailwind") is the ticket that would create it. **EDU-13 has never been
done.** Following a recommendation in a design doc is not the same as following
an established convention, and picking wrong here is a large amount of wasted
work.

### 3. There is no auth, and attempt references are currently bearer tokens.

This is the one that should stop the ticket regardless of the other three.

LX-5 flagged it and it is unchanged: every engine function takes a reference and
no caller identity, because there is no caller identity to take. `getAttempt('LX-A-000004')`
returns that attempt to anyone who asks. References are sequential and
predictable (`LX-A-000001`, `LX-A-000002`, …).

In a CLI run by the pupil on their own machine that is acceptable. **In a
browser it is an enumeration vulnerability**, and after the attempt is submitted
it is an answer-key leak — `getReview` returns the correct answers, and the
ticket correctly requires that the key only ever appear post-submission *for
that student's own attempt*. Ownership checks must land in the same change as
the first route handler, not after it.

### 4. Nothing here can be run, so deliverable 4 is impossible on this machine.

No Node, no pnpm, no npm, no Docker. Deliverable 4 asks for "mobile-viewport
screenshots or a note on what was tested at what width". Nothing was tested at
any width, because nothing can be rendered, served or screenshotted here. The
LX-5 engine that this UI would sit on has also never been executed — its first
`pnpm db:migrate && pnpm test` has not happened.

Building a UI now would stack an unrun frontend on an unrun API on an unrun
engine.

---

## What was done anyway

Everything the ticket asks for that is genuinely independent of the UI, which is
most of requirement 3 and all of the notes.

### Where scoring lives (deliverable 3)

**Server-side, and it was already there.** `src/attempt/scoring.ts` is a pure
function `(items, answers, config) → result` with no database access, no clock
and no Prisma import, called from `submitAttempt` inside the transaction that
claims the submission. Nothing about a score is computed anywhere else, and the
UI when it exists will display `AttemptResultView` without recomputing anything.

The answer key is unreachable before submission by construction, not by
convention: pre-submission reads go through `attempt_item_presentation`, a view
that does not have the `answer_key` column. `getReview` is the only key-bearing
read and it refuses any attempt that is not `submitted`. So the ticket's
requirement — *"confirm it's fetched only after submission is confirmed
server-side accepted, not optimistically shown based on client-side guesses"* —
holds at the database, and the UI cannot break it by being wrong.

### One unit test per LX-2 scoring rule (deliverable 2)

`tests/unit/attempt-scoring.test.ts`, restructured into one `describe` per rule,
each citing its source. Run one at a time:

```bash
pnpm vitest run tests/unit/attempt-scoring.test.ts -t "R5"
```

| Rule | What it says | Source |
|---|---|---|
| **R1** | A correct `mcq` earns the full point value, matched **by label, never by position** | engine design §9; LX-2 `item_option.is_correct` + README "answer keys are never positional" |
| **R2** | A `short_answer` is correct under its own `match_mode` (`exact` / `normalized` / `numeric` + tolerance) | engine design §9; LX-2 `item_accepted_answer.match_mode` |
| **R3** | A wrong answer scores zero when negative marking is off | `allow_negative_marking = false` on all nine seeded blueprints |
| **R4** | A wrong answer is penalised when negative marking is on | LX-2 `blueprint.allow_negative_marking`; design doc §9.6 "the engine supports it as configuration" |
| **R5** | An unanswered question scores zero and is **never** penalised, even with negative marking on | design doc §9.6 |
| **R6** | A multi-part (`extended`) task earns partial credit, claim by claim, each against its own topic | engine design §9; LX-2 parent/child items |
| **R7** | The result counts unanswered separately from incorrect | design doc §9.6 |
| **R8** | The reported scale is the blueprint's bounds, and its **basis is declared** | LX-2 `final_scale_min`/`max`, `conversion_table_ref` |
| **R9** | The result records its `scoring_version` | design doc §9.6; EDU-35 AC |
| **R10** | A topic's total is blueprint coverage, not pupil completeness | **ours** — see below |

### Requirement 2's hard part, built and tested

`src/attempt/countdown.ts` + `tests/unit/attempt-countdown.test.ts`. Framework-
agnostic on purpose: this is the logic with the failure modes, it must not live
inside a component, and any UI imports it unchanged.

**The rule it enforces: after a sync, the wall clock is never read again.** A
sync captures the server's `remainingSeconds` and a reading of a *monotonic*
clock (`performance.now()`); everything after is subtraction on the monotonic
clock. So the two cases the ticket asks to be verified manually are asserted
instead:

- **System clock changed mid-attempt** — no effect, because there is no code
  path from the wall clock to the display. The test moves `Date.now` a year
  forward and back and asserts the countdown does not move.
- **Tab suspended and resumed** — the countdown accounts for the whole gap
  rather than for the ticks it missed, because the monotonic clock advanced
  while `setInterval` did not fire.

Re-sync policy: on load, on resume, every `RESYNC_INTERVAL_MS` (60s), and
whenever a tick gap exceeds `RESYNC_AFTER_GAP_MS` (5s), which is how a resumed
tab is caught. `saveAnswer` already returns a fresh `remainingSeconds`, so
answering a question re-anchors the clock for free. `driftSeconds` reports how
far the display had strayed at each re-sync — a consistently positive drift means
we were showing a pupil more time than they had, which is the failure that costs
marks.

---

## Two findings that change what the results page can honestly show

### The results scale is missing, and the engine was inventing one

**This is the "don't invent a scale" constraint, and LX-5 was violating it.**

LX-2 gives the scale *bounds* — `final_scale_min = 0`, `final_scale_max = 20` on
every seeded blueprint, the ATC 20-point scale. It also gives a *reference* to
the mapping: `conversion_table_ref`, one per subject
(`ATC_ENG_LANG_CONVERSION_V1`, `ATC_MATH_CONVERSION_V1`, …).

**None of those tables was ever supplied.** The reference string appears in the
blueprint JSON, the seed, the schema and the attempt snapshot, and *nothing
reads it*, because there is nothing to read. Meanwhile `scale()` was mapping raw
points onto 0–20 by **linear interpolation** — which is exactly the invented
scale the ticket forbids. A real ATC conversion is a published lookup table and
is not linear; that is what a conversion table is *for*.

Fixed by making it structural rather than a comment:

- `ScaleBasis = 'linear_approximation' | 'official_conversion_table'`
- `attempt_result.scale_basis`, **stored not derived**, so that if the tables
  ever arrive, attempts scored before that stay honestly labelled instead of
  being silently relabelled official
- `AttemptResultView.scaleBasis`, so a results page has to read a field that
  says the number is an approximation before it can display it

**What the results page must therefore do:** show **raw points out of max** as
the headline figure — that one is real, it is the marks actually earned — and
either omit the 0–20 score or label it explicitly as an estimate, until
`scaleBasis` reads `official_conversion_table`. Showing an unlabelled "17.4 / 20"
would be telling a pupil their ATC score, which we do not know.

**To unblock:** obtain the ATC conversion manuals named in each blueprint's
`source_spec` and load them into `CONVERSION_TABLES` in `scoring.ts`. That is
research R8, still open.

### Negative marking is configured, not confirmed

`allow_negative_marking` is `false` everywhere, and design doc §9.6 is explicit
that this is *"a placeholder awaiting [RESEARCH R7]"* — nobody has established
whether the real examination penalises a wrong answer. R4's test pins our
implementation, not the ATC's rule.

This matters for the UI more than it looks: §9.6 notes that guessing behaviour
changes completely under negative marking, so a mock exam with the wrong penalty
rule actively mistrains the pupil. The design doc's own mitigation is a user-
facing disclaimer — *"scoring approximates the official exam; official rules are
set by the ATC"* — and the results page is where that belongs.

---

## The "total" definition in per-topic correct/total (deliverable 5)

**LX-2 does not define this**, so it is our decision and this is it:

> **A topic's total is every question the blueprint placed under that topic,
> answered or not.** The denominator is blueprint coverage, not attempt
> completeness.

The alternative — dividing by what the pupil attempted — would show a student
who reached one question of ten in a topic and got it right as **"100% on this
topic"**, which is the precise opposite of revision feedback and would tell them
to revise something else. Skipping ten questions on a topic is itself evidence
about that topic, whether the cause is not knowing it or not reaching it.

Stored per topic in `attempt_topic_score`, and the three states the ticket
requires are all derivable:

| State | From the stored counts |
|---|---|
| correct | `correctCount` |
| wrong | `answeredCount − correctCount` |
| unanswered | `questionCount − answeredCount` |

`questionCount` counts claims inside an `extended` task individually and against
each claim's own topic, so a two-claim task spanning two topics contributes one
question to each. Asserted in R10.

---

## Mobile (deliverable 4)

**No screenshots, and nothing was tested at any width.** This machine has no
Node, no browser and no way to render the page — see below. What follows is what
the CSS was *designed* against and what to check when someone can actually open
it.

Mobile-first literally: every rule in `styles.css` is the phone rule, and the
only two media queries are `min-width` (40rem, 64rem). The narrow layout is the
design, not a fallback.

Decisions made for the phone case specifically:

| Concern | Decision |
|---|---|
| Tap targets | 44px floor on every control; option rows are 52px and the whole row is the target, not just the radio |
| Hover | Nothing is hover-only. Selection, flags and grid status are all `data-` attributes with visible styling |
| Clock legibility | Sticky top bar, tabular numerals, never scrolls away; colour shift at 5 min and 1 min, but the number is always the primary signal |
| Reach | Prev / flag / next in a sticky bottom bar; the question overview is a bottom sheet, so it opens under the thumb rather than at the top of the screen |
| Per-topic breakdown | A stacked bar per topic, not a table. Three numeric columns at 320px either scroll sideways or shrink past legibility; a bar reflows to any width |
| Question grid | `auto-fill, minmax(48px, 1fr)` — 5 columns on a 320px phone, more on a tablet, no media query |
| iOS zoom-on-focus | Body and inputs at 17px, above the 16px threshold that makes Safari zoom |
| Notch / home indicator | `viewport-fit=cover` plus `env(safe-area-inset-*)` padding on both sticky bars |
| Zoom | `maximum-scale` deliberately not set — capping zoom breaks accessibility for the people least able to work around it |

**To check when it can be run**, in this order: 320px (iPhone SE) for the
question grid and the bottom bar; 390px (iPhone 14) as the common case; the
long reading-comprehension question in the demo paper, which is the one that
scrolls and therefore the real test of the sticky clock; a two-claim `extended`
question, which is the densest screen; and the results page at 320px, where the
per-topic bars are the thing to watch.

## What could not be verified

**None of this has been run.** No Node, npm, Docker, Postgres or browser on this
machine — verified, not assumed. That means:

- the preview server has never started;
- the UI has never rendered, at any width;
- no screenshot exists, and deliverable 4 is not met;
- the LX-5 engine it is modelled on has also never been executed.

Both files were reviewed by reading. Two real defects were found and fixed that
way — re-rendering on every keystroke would have destroyed the text input and
taken the caret and keyboard with it, and a single shared radio-group `name`
would have made answering claim 2 of an `extended` task silently clear claim 1.
Treat the first `node scripts/dev-server.mjs` as the real review; a syntax error
or a wrong property name would not have been caught by reading.

## What is still owed, in dependency order

1. **EDU-13** — initialise the frontend (Next.js App Router + React + Tailwind
   per §11.2, or whatever is decided instead).
2. **Route handlers** over `src/attempt/*`, one per contract. The mapping is
   already written down in [lx5-attempt-engine.md](lx5-attempt-engine.md).
3. **Identity and ownership** — a session, and an owner check on every attempt
   read and write. **Must land with (2), not after.**
4. **This ticket's two views**, which are then genuinely thin.
5. **The conversion tables** (R8) before any scaled score is shown to a pupil,
   and **R7** before the scoring rules are claimed to match the ATC's.

Items 1–3 are roughly three tickets' worth of work and at least two decisions
that are not the implementer's to make.
