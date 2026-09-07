# The attempt engine — design note

**Status: design agreed, not yet implemented.** The four decisions that were open
are recorded in §7 with the reasoning that produced them. §8 (schema) and §9
(contracts) are what gets built.

The run-time counterpart to LX-2 (blueprints) and LX-3/LX-4 (authoring and
review): given a blueprint, assemble a paper, and let a pupil take it with the
server as the sole authority on the clock, the paper, and the answer key.

---

## 1. What already exists, and what does not

Read before designing: `prisma/migrations/*` (the two hand-authored migrations),
`prisma/schema.prisma`, `src/authoring/*`, `docs/armenian-exam-prep-platform-design.md`
§§8–12, `docs/adr/0001`, `docs/adr/0002`.

**Exists and will be used unchanged**

| Thing | Where | Note |
|---|---|---|
| `blueprint` / `blueprint_section` / `blueprint_rule` | LX-2 migration | `duration_minutes` is on the blueprint. Rules carry `topic_id?`, `difficulty?`, `format?`, `include_descendants`, `item_count`, `point_value_per_item` |
| `blueprint_rule_supply` (view) | LX-2 migration | Already computes "how many approved items can this rule draw on", with the subtree semantics of `include_descendants` defined in exactly one place. **The generator must reuse this, not re-derive it** |
| `item` / `item_option` / `item_accepted_answer` | LX-2 migration | `status = 'approved'` is the eligibility gate. `item_option.is_correct` and `item_accepted_answer.value` are the answer key |
| Item parts | `item.parent_item_id`, `part_ordinal` | An `extended` item's claims are child `item` rows. Only top-level items are selected into a paper; parts come with their parent |
| Status-transition trigger pattern | LX-3 migration | The house pattern for a state machine: a DB trigger refuses illegal transitions, so a psql session cannot do what the CLI will not |

**Does not exist — this is the part the ticket assumes and the repo does not have**

1. **There is no API framework and no HTTP layer at all.** Dependencies are
   `@prisma/client`, `csv-parse`, `zod`. No Next.js, no Express, no route
   handlers, no `src/app`. The README says so plainly: *"There is no web
   application; authoring and review are CLIs over the same database."* The
   design doc recommends Next.js App Router (§11.2) but none of it is built.
   **There is therefore no house style for request/response shape or error
   handling to match** — only the CLI/service style in `src/authoring`
   (`AuthoringError` carrying a list of problems, a thin `scripts/*.ts` shell
   over a service module).
2. **There is no student, user, session or auth model.** The only identity table
   is `content_author`, and the LX-2 migration is explicit that this is
   deliberate: *"Authors are internal content staff, never pupils. Kept separate
   from the (not-yet-existing) pupil identity table on purpose … merging the two
   would put minors' rows in the provenance chain."* So there is nothing to
   reuse, and reusing `content_author` is specifically forbidden.
3. **There is no attempt or session state machine**, and no `attempt`,
   `exam_attempt`, `student_answer` or equivalent table. The only state machine
   in the codebase is the item lifecycle.
4. **There is no approved content.** The ENG bank is 240 items in
   `data/items/ENG/`, all of them drafts on disk — nothing has been loaded or
   reviewed. The engine will have an empty pool until LX-4 review is done.

**Conflicts between this ticket and the existing design doc** — flagged, not
silently resolved. All three are in §7.

---

## 2. Attempt lifecycle

```
                    POST /attempts            (generate: select items, persist)
                          │
                          ▼
                    ┌───────────┐   never started, TTL 24h    ┌───────────┐
                    │ generated │ ──────────────────────────▶ │ abandoned │
                    └───────────┘                             └───────────┘
                          │ start  (sets started_at, deadline_at)
                          ▼
                    ┌─────────────┐ ◀────┐ save answer (idempotent upsert)
                    │ in_progress │ ─────┘
                    └─────────────┘
                          │ submit  (atomic; scores exactly once)
                          ▼
                    ┌───────────┐
                    │ submitted │   terminal
                    └───────────┘
```

`expired` is **not** a stored state. An attempt whose `deadline_at` has passed is
still `in_progress` in the table until something closes it; closure always ends
at `submitted`, with `submission_reason ∈ ('student', 'expiry')` recording which.
One terminal state keeps scoring, completion-rate analytics and the review screen
from needing two code paths, and the design doc's warning (§9.5) that dangling
expired attempts corrupt the completion-rate metric — the metric the MVP is
judged on — is handled by a sweeper rather than by a second state.

### What each state exposes and permits

| State | Client can see | Client can do | Server-only |
|---|---|---|---|
| `generated` | blueprint name, duration, item count, section structure | start, abandon | the selected items — **not returned until start**, so a pupil cannot pre-read the paper while the clock is stopped |
| `in_progress` | stems, options (presented order), item/topic ids, ordinals, own saved answers, flags, **`remaining_seconds` computed server-side** | save an answer, flag, submit | every answer key; `deadline_at` arithmetic; which items exist beyond those returned |
| `submitted` | everything above **plus** correct answers, per-item correctness, explanations, score, per-topic breakdown | nothing — all writes refused | scoring internals |
| `abandoned` | that it lapsed | start a new attempt | — |

Transitions are enforced by a DB trigger (`lx_attempt_transition`), mirroring
LX-3's item trigger, so the rules hold for a psql session at 23:00 and not only
for the service layer.

---

## 3. The answer-key boundary — structural, not vigilance

The invariant: **no answer key is serialisable before submission.** Built in
three layers, the first of which makes the mistake impossible rather than
detectable.

**Layer 1 — the column does not exist in what pre-submission code reads.**

`attempt_item` carries two JSONB columns:

| Column | Contents | Read by |
|---|---|---|
| `presented` | stem, options in presented order (`label`, `body`), ordinal, topic code, point value | rendering, pre- and post-submission |
| `answer_key` | correct option label, accepted answers, explanation | scoring and post-submission review **only** |

and a view that physically lacks the second one:

```sql
CREATE VIEW attempt_item_presentation AS
  SELECT id, attempt_id, ordinal, item_id, topic_id, point_value, presented
    FROM attempt_item;          -- answer_key is not in the select list
```

The pre-submission repository reads **only from this view**. You cannot select a
column a view does not have, so "remember not to include it" is not a rule
anybody has to remember. This is the same instinct as LX-3 putting the
second-pair-of-eyes rule in a trigger instead of a code review checklist.

**Layer 2 — a DTO type with no field for it.** `AttemptItemView` is defined from
the view's row type. There is no optional `isCorrect`, so adding one is a
deliberate type change a reviewer will see in the diff, not a leaked property.

**Layer 3 — the test** (ticket Step 7). A dedicated test walks *every* response
body from every pre-submission operation, recursively, and asserts that no key
matching `/is_?correct|answer_?key|correct_(option|answer)|accepted_?answers/i`
appears at any depth, and that no value equals the known-correct option label of
any item in the paper. It fails if a future change adds the field back.

**Why the key is snapshotted at all.** Approved items are frozen but not
immutable — an item can be withdrawn to `draft`, edited and re-approved. Scoring
an attempt against the *current* item would score a pupil against a question
they were never shown. Snapshotting both halves at generation time makes an
attempt self-contained and its review exact forever, which is the design doc's
§8.2 Decision 2 applied to this schema.

---

## 4. Generation

```
1. Load blueprint (must be `active`), its sections and rules, in ordinal order.
2. Snapshot the blueprint (duration, totals, section structure) onto the attempt.
3. For each rule, in order:
     a. eligible = approved, top-level, subject-matched items satisfying the
        rule's topic (subtree if include_descendants), difficulty, format
        — the same predicate as blueprint_rule_supply, reused not re-written.
     b. minus items already chosen for this attempt (a rule may not reuse one)
     c. minus recently-seen items for this student   ← policy, see §7 Q4
     d. if |eligible| < rule.item_count  → record a shortfall
     e. otherwise sample item_count without replacement, seeded PRNG
4. If any shortfall → fail (see §7 Q3). Never return a short paper.
5. Order items by section ordinal, then shuffled within the section (seeded).
6. Persist attempt + attempt_item rows with both snapshots. Clock not started.
```

`seed` and `generator_version` are persisted for audit and debugging only. The
persisted `attempt_item` rows are the truth, never a seed replay — design doc
§9.3, and it is right: a replay only reproduces the paper if the pool, weights
and algorithm are byte-identical a month later, and they will not be.

### Failing loudly

A shortfall returns a structured error naming every failed rule, not just the
first — the same "report every problem in one pass" contract as `AuthoringError`
and the taxonomy importer:

```
AttemptGenerationError: blueprint LX_ENG_TOPIC_WEIGHTED cannot be satisfied
  - section 1 rule 4 (ENG_READ_INF, mcq, medium): needs 3, 9 approved,
    7 excluded as recently seen, 2 available
  - section 3 rule 2 (ENG_READ_INF, extended, any): needs 4, 12 approved,
    12 excluded as recently seen, 0 available
```

Each line separates *approved*, *excluded*, and *available* so the reader can
tell "we never wrote enough" from "this pupil has seen them all" — two problems
with completely different fixes. The test depletes a node's pool and asserts the
failure, not a truncated success.

---

## 5. Time

- `started_at` and `deadline_at` are written server-side at start;
  `deadline_at = started_at + blueprint.duration_minutes`, taken from the
  **snapshot**, so changing a blueprint's duration next year does not move a
  running attempt's deadline.

- `remaining_seconds` is computed as `deadline_at - now()` **in Postgres**, on
  every read. No client-reported duration is accepted anywhere; there is no field
  for one in any request schema.
- Resume is therefore free: fetching the attempt after any interval returns the
  true remaining time. The test starts an attempt, moves the persisted `started_at`
  backwards to simulate elapsed wall-clock, re-fetches, and asserts the remaining
  time reflects server time.
- Every write checks the deadline **in the same statement that performs the
  write**, not in a read-then-write pair.

Expiry policy is open — §7 Q2.

---

## 6. Answers, submission, concurrency

**Saving** — one row per item, primary key `attempt_item_id`, so the save is a
trivially idempotent upsert (design doc §12.1). Each save persists immediately;
nothing is buffered until submit. The write is guarded in-statement:

```sql
INSERT INTO attempt_answer (attempt_item_id, response, flagged, answered_at)
SELECT ai.id, $2, $3, now()
  FROM attempt_item ai JOIN attempt a ON a.id = ai.attempt_id
 WHERE ai.id = $1 AND a.status = 'in_progress' AND now() <= a.deadline_at
ON CONFLICT (attempt_item_id) DO UPDATE SET response = ..., answered_at = now();
-- zero rows affected = not in progress, or late. Never a check-then-act.
```

**Submitting** — the guard is an atomic conditional update, not an application
check:

```sql
UPDATE attempt
   SET status = 'submitted', submitted_at = now(), submission_reason = $2
 WHERE id = $1 AND status = 'in_progress'
RETURNING id;
```

Zero rows returned means another caller won the race; the loser re-reads and
returns the existing result rather than scoring again. Belt and braces:
`attempt_result` has `attempt_id` as its **primary key**, so a second insert
fails at the database even if the conditional update were ever weakened. The test
fires two submits concurrently and asserts exactly one `attempt_result` row and
one score.

**Scoring** is a pure function `(items, answers, scoringConfig) → result` with no
database access, unit-testable without Postgres — design doc §9.6, and the same
separation `src/authoring/preflight.ts` already uses. It must handle all three
formats the item schema actually has, not the single-choice-only model the design
doc assumed: `mcq` (one correct label), `short_answer` (match against accepted
answers by `match_mode`), and `extended` (score each part, sum to the parent's
point value). Per-topic breakdown is materialised at scoring time.

---

## 7. Decisions, and the questions that forced them

### Q1. There is no HTTP layer, no student model, and no auth. What is in scope?

The ticket says "do not invent a new user/session model if one exists". None
exists. The engine cannot be built without deciding how far this ticket reaches.

> **Decided: engine + CLI, no HTTP.** `src/attempt/*` as a service module in the
> shape of `src/authoring/*`, a minimal `student` table, and a `pnpm attempt`
> CLI in the shape of `scripts/item.ts`. Contracts are typed function
> signatures (§9); an HTTP layer maps onto them one-to-one when identity lands.
> Next.js, Auth.js and the §9.8 route surface stay out of this ticket.
>
> This does not weaken the answer-key guarantee: the boundary is enforced at the
> repository and view layer, which is where it has to be regardless of what
> serialises the result. The Step 7 test walks the service-layer return values —
> the same objects any future route handler would `JSON.stringify`.

### Q2. LX-2 does not encode reject-vs-auto-submit

The ticket says the expiry behaviour "must be a field on the blueprint per LX-2,
not something you invent here". **It is not there.** `blueprint` has
`duration_minutes` and nothing else about time; there is no expiry, grace or
deadline-behaviour column, and no enum for one. The ticket's premise is wrong
about the current schema.

The design doc (§9.5) is the only place that takes a position, and it takes two,
because they answer different questions:

- a **late write** (an answer or a manual submit after `deadline_at`) is
  *rejected*, with a 30-second grace window to absorb network latency and clock
  skew;
- an **abandoned** attempt left past its deadline is *auto-submitted* by a
  nightly job and scored with whatever was answered.

Those are compatible, and I think both are right. But the design doc is v0.1
"design only", so it is not an LX-2 decision either. Adding the field is a small
migration, and it is the right home for it — but which behaviour, and the
default, is a product call.

> **Decided: both, as design doc §9.5 has it.** LX-2 gains
> `blueprint.late_write_policy` (`reject` | `accept_within_grace`, default
> `accept_within_grace`) and `blueprint.grace_seconds` (default 30). A late
> answer or a late manual submit is refused once past `deadline_at +
> grace_seconds`. Independently — and regardless of the policy — an attempt left
> `in_progress` past its deadline is auto-submitted and scored with whatever was
> answered, by `sweepExpired`. The policy governs *late writes*; the sweeper
> governs *abandonment*. They are different questions and the schema now says so.
>
> `expiry_behaviour` was rejected as a name: it reads as if it covered both, and
> it does not.

### Q3. "Fail loudly" contradicts the design doc's relaxation ladder

The ticket requires a hard, specific failure when a rule cannot be satisfied.
Design doc §9.4 requires the opposite: a six-step relaxation ladder (relax
difficulty → parent topic → recency → any topic → shorten the paper → refuse),
with every relaxation recorded in `generation_notes`, on the explicit reasoning
that *"with 300 questions in one subject, blueprint rules will be unsatisfiable"*.

Both cannot be built as the default.

> **Decided: fail loudly is the default; the ladder is deferred but not
> foreclosed.** Any shortfall aborts generation with the per-rule breakdown in
> §4. `attempt.generation_notes` is created now and stays empty, and
> `generateAttempt` takes no relaxation flag yet — the column is the hook §9.4
> will need, not a half-built ladder. When the ladder is built it becomes an
> explicit opt-in, never the default, so a silently-shortened paper is never
> reachable by accident.

### Q4. "Recently seen" has a hard arithmetic limit here, and it is three

The ticket asks for recent-history exclusion and for "recently" to be explicit.
The design doc §9.2 warns against hard exclusion — *"down-weight, never exclude
outright — hard exclusion starves small pools"*.

The ENG bank makes this concrete rather than theoretical. It was authored to
exactly **3×** every blueprint rule. With hard exclusion of everything a pupil
has seen:

| Attempt | `ENG_READ_MAIN` easy pool (6) | Result |
|---|---|---|
| 1st | 6 available, take 2 | ok |
| 2nd | 4 available, take 2 | ok |
| 3rd | 2 available, take 2 | ok |
| 4th | **0 available, need 2** | **hard failure** |

So hard exclusion gives each pupil **exactly three non-overlapping papers and
then a wall** — which is precisely what the content ticket was scoped to deliver,
and no more. Whether the fourth attempt should fail, repeat items, or
down-weight-and-repeat is a product decision, not an engineering one.

> **Decided: exclude any item presented in this student's last 3 attempts on the
> same blueprint, then fail.** `RECENT_ATTEMPT_WINDOW = 3` is a named constant
> with this table beside it, not a magic number. The window is attempt-based
> rather than day-based because the constraint is the size of the pool, and the
> pool does not refill with the passage of time.
>
> The consequence is deliberate and should be read as a feature: the fourth
> attempt fails with a message naming the exhausted rules, and the fix it points
> at — write more items — is the true one. A down-weighting scheme would instead
> quietly start repeating questions, which is the failure the pupil notices and
> we do not.

---

## 8. Schema

One hand-authored migration, `prisma/migrations/<ts>_lx5_attempt_engine/`, on the
same terms as LX-2 and LX-3: the SQL is the source of truth, `schema.prisma`
mirrors it for the generated client, and `pnpm db:drift` output is read rather
than trusted (the new view and partial indexes will show as drops, expected).

**Amending LX-2** — two columns on `blueprint`, per Q2:

```sql
CREATE TYPE blueprint_late_write_policy AS ENUM ('reject', 'accept_within_grace');

ALTER TABLE blueprint
  ADD COLUMN late_write_policy blueprint_late_write_policy
    NOT NULL DEFAULT 'accept_within_grace',
  ADD COLUMN grace_seconds integer NOT NULL DEFAULT 30
    CHECK (grace_seconds >= 0 AND grace_seconds <= 300);
```

**New tables**

| Table | Purpose | Notes |
|---|---|---|
| `student` | The pupil identity join point | `id`, `external_ref` (unique, opaque), `display_name?`, `locale`, `created_at`, `deleted_at`. **No email, no birth date, no school** — design doc §22.1 data minimisation, and these are minors. Deliberately not `content_author`; the LX-2 migration forbids merging them |
| `attempt` | One paper, one pupil | `public_ref` (`LX-A-000001`, allocated the same way item refs are), `student_id`, `blueprint_id`, `subject_id`, `status`, `seed`, `generator_version`, `blueprint_snapshot`, `generation_notes`, `started_at`, `deadline_at`, `submitted_at`, `submission_reason` |
| `attempt_item` | One question as presented | `ordinal`, `section_ordinal`, `rule_id`, `item_id`, `topic_id`, `point_value`, **`presented`** jsonb, **`answer_key`** jsonb |
| `attempt_answer` | The pupil's response | PK is `attempt_item_id`, which makes the save a one-statement idempotent upsert |
| `attempt_result` | The score | PK is `attempt_id` — the second guard against double-scoring |
| `attempt_topic_score` | Per-topic breakdown | PK `(attempt_id, topic_id)`, materialised at scoring time |

**Enums:** `attempt_status ('generated','in_progress','submitted','abandoned')`,
`attempt_submission_reason ('student','expiry')`.

**Constraints and indexes that carry rules rather than performance**

```sql
UNIQUE (attempt_id, ordinal)     -- deterministic order
UNIQUE (attempt_id, item_id)     -- one item never appears twice in a paper
CHECK (status <> 'in_progress' OR (started_at IS NOT NULL AND deadline_at IS NOT NULL))
CHECK (status <> 'submitted'   OR (submitted_at IS NOT NULL AND submission_reason IS NOT NULL))
CREATE INDEX attempt_expiry_idx ON attempt (deadline_at) WHERE status = 'in_progress';
CREATE INDEX attempt_recent_idx ON attempt (student_id, blueprint_id, created_at DESC);
```

**The trigger**, mirroring LX-3's `item` transition trigger so the state machine
belongs to the database and not to `src/`:

```
generated   → in_progress | abandoned
in_progress → submitted
everything else raises. Nothing may be INSERTed at 'submitted'.
started_at / deadline_at / submitted_at are trigger-maintained and ignore
whatever the caller passes — the same rule LX-3 applies to approved_at.
```

**The view**, which is the answer-key boundary (§3):

```sql
CREATE VIEW attempt_item_presentation AS
  SELECT id, attempt_id, ordinal, section_ordinal, item_id, topic_id,
         point_value, presented
    FROM attempt_item;
```

---

## 9. Contracts

`src/attempt/index.ts` — the whole public surface. No Prisma outside
`repository.ts`; `generator.ts` and `scoring.ts` import nothing from the db layer
(design doc §11.3, ADR-002's rule applied here).

```ts
// Generation. Throws AttemptGenerationError listing every unsatisfiable rule.
generateAttempt(prisma, {
  blueprintCode: string
  studentRef: string
  seed?: bigint                       // omitted = generated and persisted
}): Promise<AttemptSummary>           // `generated`; carries NO items

startAttempt(prisma, ref: string): Promise<AttemptView>   // sets the clock
getAttempt (prisma, ref: string): Promise<AttemptView>    // resume

saveAnswer(prisma, ref: string, ordinal: number, {
  response: unknown                   // shape validated per item format by zod
  flagged?: boolean
}): Promise<{ savedAt: Date; remainingSeconds: number }>

submitAttempt(prisma, ref: string): Promise<AttemptResultView>
sweepExpired(prisma): Promise<string[]>          // auto-submit abandoned attempts
getReview  (prisma, ref: string): Promise<AttemptReviewView>   // submitted only
```

**The types are the boundary.** `AttemptItemView` has no field that could hold a
key, and is built from the view's row type, so adding one is a visible type change:

```ts
interface AttemptItemView {
  ordinal: number
  sectionOrdinal: number
  itemRef: string
  topicCode: string
  format: 'mcq' | 'short_answer' | 'extended'
  pointValue: number
  stem: string
  options?: { label: string; body: string }[]        // no isCorrect
  parts?: AttemptItemView[]                           // no key at any depth
  answer?: { response: unknown; flagged: boolean; answeredAt: Date }
}

interface AttemptView {
  ref: string
  status: 'generated' | 'in_progress' | 'submitted' | 'abandoned'
  blueprintCode: string
  remainingSeconds: number | null      // computed in Postgres from deadline_at
  deadlineAt: Date | null
  items: AttemptItemView[]
}
```

`AttemptResultView` and `AttemptReviewView` are the only types that carry
correctness, and they are only ever returned by `submitAttempt` and `getReview`,
both of which refuse an attempt that is not `submitted`.

**Scoring** — pure, `(items, answers, config) → result`, versioned by
`scoring_version`, and it must handle all three formats the item schema really
has rather than the single-choice model the design doc assumed:

| Format | Correct when | Credit |
|---|---|---|
| `mcq` | response equals the keyed option's **label** (never its position) | whole `point_value` |
| `short_answer` | response matches an accepted answer under its `match_mode` (`exact` / `normalized` / `numeric` with `numeric_tolerance`) | whole `point_value` |
| `extended` | each part scored independently | sum of the correct parts' point values |

`blueprint.allow_negative_marking` is honoured (it is `false` everywhere today).
Unanswered is counted separately from incorrect even though both score zero — a
pacing problem and a knowledge problem need different feedback (design doc §9.6).

**CLI** — `scripts/attempt.ts`, `pnpm attempt <command>`:

```bash
pnpm attempt students add <REF> [NAME]
pnpm attempt new <BLUEPRINT_CODE> --student <REF>   # -> LX-A-000001, generated
pnpm attempt start   <REF>                          # -> in_progress, clock runs
pnpm attempt show    <REF>                          # resume; remaining time
pnpm attempt answer  <REF> <ORDINAL> <RESPONSE> [--flag]
pnpm attempt submit  <REF>
pnpm attempt review  <REF>                          # submitted only
pnpm attempt sweep                                  # auto-submit the abandoned
```

---

## 10. Not in this note

Practice mode, weak-topic targeting, review-screen UI, attempt history
pagination, account deletion, and the `duplicate_of` sibling exclusion from
design doc §9.2 (no such link exists in the current schema). All Post-MVP.
