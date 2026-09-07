# LX-5 — the attempt engine

The record for the "server-authoritative attempt generation and submission"
ticket: what was built, the two decisions the ticket asked to be written down,
and the three places where the ticket's premises did not match the repository.

The design that this implements is [attempt-engine-design.md](attempt-engine-design.md).
That note was written first and agreed; this one records what changed on contact
with the code and what a reviewer needs to check.

---

## Three premises in the ticket that the repository does not meet

Flagged rather than quietly worked around, because each one changes what "done"
means for this ticket.

### 1. LX-2 does not encode the late-submission rule. It never did.

The ticket says to read LX-2 for "the time-limit rule and what should happen on a
late submission — don't assume; LX-2 already decided this", and to stop and flag
if the rule is not findable.

**Half of it is there and half of it is not.**

- The **time limit** is LX-2's: `blueprint.duration_minutes`, one column, per
  paper. It is used unchanged.
- The **late-submission behaviour** is not in LX-2 at all. There is no expiry
  column, no grace column, no deadline-behaviour enum, and no CHECK or trigger
  that mentions either. `git grep -i 'expir\|grace\|late'` over
  `prisma/migrations/20260826120000_lx2_taxonomy_and_blueprints/` returns
  nothing. The ticket's premise is wrong about the schema.

So the rule was not "findable", and per the ticket that is a stop-and-flag. What
stopped this from being a blocking question is that **the decision had already
been taken in this repository, by someone other than the implementer**:
[attempt-engine-design.md §7 Q2](attempt-engine-design.md) records it, with the
reasoning, as an agreed design decision. Implementing an agreed decision is not
inventing a default. If §7 Q2 is not in fact agreed, this is the thing to argue
with before the migration lands.

### 2. There is no auth, no session handling and no student model to reuse

The ticket says to reuse "existing auth/session handling in the codebase, so
'which student' and 'which attempt belongs to them' reuses what's already there".

There is none. The repository has no HTTP layer, no framework, no session store
and no user table. The only identity table is `content_author`, and the LX-2
migration is explicit that reusing it is forbidden:

> Authors are internal content staff, never pupils. Kept separate from the
> (not-yet-existing) pupil identity table on purpose … merging the two would put
> minors' rows in the provenance chain.

LX-5 therefore adds a **minimal `student` table** — an opaque `external_ref`, an
optional display name, a locale. No email, no birth date, no school. It is a join
point for whatever identity provider eventually lands, not an identity store, and
it is deliberately not a place a minor's personal data accumulates.

**Ownership is not enforced yet, and that is a known gap.** `getAttempt(ref)`
does not check that the caller owns the attempt, because there is no caller
identity to check it against. The check belongs at the boundary that has a
session, and the shape it takes is one line in each function once that exists.
Until then an attempt reference is a bearer token, which is acceptable for a CLI
run by the pupil themselves and is **not acceptable over HTTP** — see the
checklist at the bottom.

### 3. "Two endpoints" — there is nothing to hang an endpoint on

No Next.js, no Express, no route handlers, no `src/app`. Adding a web framework
is a larger decision than this ticket, and the design note (§7 Q1) decided
against smuggling it in.

What was built instead is the same shape the authoring half already has: a
service module (`src/attempt/*`) plus a CLI (`scripts/attempt.ts`). The functions
are the contracts, and an HTTP layer maps onto them one to one:

| Ticket's endpoint | This ticket's contract |
|---|---|
| `POST /attempts` | `generateAttempt(prisma, { blueprintCode, studentRef })` |
| — (start the clock) | `startAttempt(prisma, ref)` |
| `GET /attempts/:id` | `getAttempt(prisma, ref)` |
| answer submission | `saveAnswer(prisma, ref, ordinal, { response, flagged })` |
| final submit | `submitAttempt(prisma, ref)` |
| expiry sweep | `sweepExpired(prisma)` |
| post-submission review | `getReview(prisma, ref)` |

This does not weaken the answer-key guarantee. The boundary is enforced at the
view and repository layer, which is where it has to be regardless of what
serialises the result, and the requirement-5 test walks the service-layer return
values — the same objects a route handler would `JSON.stringify`.

---

## The two decisions the ticket asked to be recorded

### "Recently seen" is the student's last **3 attempts on the same blueprint**

`RECENT_ATTEMPT_WINDOW = 3` in `src/attempt/generator.ts`, with this table beside
it rather than as a bare number.

The figure is arithmetic, not taste. The ENG bank was authored to exactly 3× every
blueprint rule, so with hard exclusion of everything a pupil has already seen:

| Attempt | `ENG_READ_MAIN` easy pool (6) | Result |
|---|---|---|
| 1st | 6 available, take 2 | ok |
| 2nd | 4 available, take 2 | ok |
| 3rd | 2 available, take 2 | ok |
| 4th | **0 available, need 2** | **generation fails** |

A window wider than 3 buys nothing, because the pool is exhausted at 3 either
way. A window narrower than 3 starts repeating questions while unseen ones are
still on the shelf, which is the only thing the exclusion exists to prevent.

**Attempt-based, not day-based.** The constraint is the size of the approved pool
and a pool does not refill with time. "Last 30 days" would mean a pupil who sat
four papers in one evening gets repeats and a pupil who spread them over five
weeks does not, for no reason a pupil could understand.

**The fourth attempt fails, and that is deliberate.** The ticket says that if
excluding recent items would make a rule unsatisfiable, that is a product
question to flag rather than something to silently fall back from. This is the
flag: the exclusion is hard, the failure names the exhausted rules, and the
error distinguishes the two causes explicitly —

```
AttemptGenerationError: blueprint LX_ENG_TOPIC_WEIGHTED cannot be satisfied
  - section 1 rule 4 (ENG_READ_INF, mcq, medium): needs 3, 9 approved,
    7 excluded as recently seen, 0 already used by an earlier rule, 2 available
```

`9 approved` versus `7 excluded as recently seen` is the whole point. "We never
wrote enough" and "this pupil has seen them all" are different problems with
different fixes, and one number for both would hide which you have.

**The open product question**, which is not the engineer's to answer: what should
the fourth attempt do? Fail (today), repeat items, or down-weight and repeat? The
platform design doc §9.2 wants down-weighting; the design note's §7 Q4 argues
that quietly repeating is the failure a pupil notices and we do not. Until
someone decides, the honest behaviour is the loud one. `recentAttemptWindow` is
an option on `generateAttempt`, so changing the policy is a caller-side change,
not a rewrite.

### Late submissions are **rejected**; abandoned attempts are **auto-submitted**

Both, because they are two different questions and one answer for both would be
wrong for one of them. This is design note §7 Q2, implemented as two new columns
on `blueprint`:

```sql
late_write_policy blueprint_late_write_policy NOT NULL DEFAULT 'accept_within_grace'
grace_seconds     integer NOT NULL DEFAULT 30 CHECK (grace_seconds BETWEEN 0 AND 300)
```

- **A late write is refused.** An answer or a manual submit arriving after
  `deadline_at + grace_seconds` gets an error, and nothing is written. The grace
  window absorbs network latency and client clock skew; it is capped at 300
  seconds because a grace window long enough to be worth gaming is not a grace
  window.
- **An abandoned attempt is auto-submitted**, by `sweepExpired`, regardless of
  the policy, and scored with whatever was saved before the deadline. The pupil
  who closed the tab is not the pupil typing past the bell.

**What the ticket's requirement 4 asks to be tested** — that a late request
cannot smuggle answers past the deadline — is structural here rather than
checked: `submitAttempt(prisma, ref)` **takes no answers**. There is no request
body, no parameter, and no field in any schema through which an answer could
arrive at submission time. Everything marked was written by `saveAnswer` while
the attempt was open. The test asserts the behaviour; the signature is why it
holds.

Both columns are snapshotted onto the attempt at generation, so editing a
blueprint cannot change the rules of an attempt already in progress.

---

## How each guarantee is enforced

The pattern this repository already uses: the rule lives in the database, and the
service layer only makes following it the short path.

| Requirement | Enforced by | Not by |
|---|---|---|
| No key before submission | `attempt_item_presentation`, a view with no `answer_key` column | remembering to omit it |
| No client timestamps | `lx_attempt_transition` overwrites `started_at`/`deadline_at` on every write | ignoring a request field |
| Deadline on writes | `write_deadline_at`, a generated column, in the same statement that writes | a read-then-write check |
| One scoring only | `UPDATE … WHERE status = 'in_progress'` + `attempt_result.attempt_id` PRIMARY KEY | an `if (alreadySubmitted)` |
| Only approved content | `lx_rule_eligible_items`, the same predicate as `blueprint_rule_supply` | a `where` clause per query |

### The answer-key boundary, in three layers

1. **The column is not in what pre-submission code reads.** `readPresentation`
   selects from `attempt_item_presentation`. You cannot select a column a view
   does not have.
2. **The types have no field for it.** `AttemptItemView` carries no
   `isCorrect` at any depth, so adding one is a visible type change in a diff.
   The naming rule: `*View` is client-facing, `*Key` is server-only and is
   reached from exactly two functions, both of which refuse a non-`submitted`
   attempt.
3. **A test walks every pre-submission response body recursively** and fails on
   any key matching `/is_?correct|answer_?key|correct_?(option|answer|label)|accepted_?answers|explanation/i`,
   and separately asserts that a presented option has exactly the fields `label`
   and `body`.

One subtlety worth knowing about: `saveAnswer` validates a submitted option label
against the **presented** options, never against the key. Validating against the
key would leak it through the error message — a hole that survives an audit of
response shapes, because the leak is not in a response shape.

### Confirming only reviewed content reaches a pupil

Deliverable 4. Selection goes through one database function,
`lx_rule_eligible_items`, whose predicate is deliberately identical to LX-2's
`blueprint_rule_supply` view, plus an explicit `source_spec` assertion:

```sql
AND i.status = 'approved'
AND i.parent_item_id IS NULL
AND i.source_spec IS NOT NULL AND btrim(i.source_spec) <> ''
```

There is no second query path — `src/attempt/repository.ts` has exactly one
function that produces candidate item ids, and it calls this. The `source_spec`
clause is redundant today, because LX-3 made the column `NOT NULL` with a
non-blank CHECK at INSERT, so no row can exist without one. It is restated
anyway, so the eligibility rule answers the ticket's question on its own rather
than by reference to a constraint three migrations away.

The audit query, to run against a live database:

```sql
-- Must return zero rows: anything a pupil was shown that was not approved
-- content with a source_spec.
SELECT a.public_ref, i.public_ref, i.status, i.source_spec
  FROM attempt_item ai
  JOIN attempt a ON a.id = ai.attempt_id
  JOIN item    i ON i.id = ai.item_id
 WHERE i.status <> 'approved'
    OR i.source_spec IS NULL
    OR btrim(i.source_spec) = '';
```

The integration test asserts the same thing from the other side: it draws the
pool dry over three attempts and checks that a draft sitting in the same topic
never appears.

---

## Tests, mapped to the acceptance criteria

Each requirement is its own named `describe`, separately runnable:

```bash
pnpm vitest run tests/integration/attempt-engine.test.ts -t "requirement 4"
```

| # | Requirement | Where |
|---|---|---|
| 1 | Blueprint-satisfying generation, loud failure | `attempt-engine.test.ts`, `attempt-selection.test.ts` |
| 2 | Randomized selection, recent-item avoidance | both files |
| 3 | Resumable state, server-computed elapsed time | `attempt-engine.test.ts` |
| 4 | Server-side deadline, late-write rule | `attempt-engine.test.ts` |
| 5 | No key before submission | `attempt-engine.test.ts` |
| 6 | Incremental answer saving | `attempt-engine.test.ts` |
| 7 | Idempotent submission | `attempt-engine.test.ts` |

`tests/unit/*` need no database and are where a selection or marking regression
is diagnosed; `tests/integration/*` need a migrated Postgres and are where the
database's guarantees are proved to be the database's.

**On moving the clock in tests.** `started_at` and `deadline_at` cannot be
changed by any UPDATE, which is the property requirement 4 rests on — so the
tests that need elapsed time disable `attempt_transition_guard`, move the clock,
and re-enable it. Having to do that is the proof that the guard works: there is
no application path that can.

---

## Not built, and what the next person has to do

- [ ] **Ownership checks.** Every function takes a reference and no caller
      identity, because there is no caller identity. Over HTTP an attempt
      reference would be a bearer token. **This must be closed in the same PR as
      the first route handler**, not after it.
- [ ] **`sweepExpired` has no scheduler.** It is a function and a CLI command;
      nothing calls it on a timer. Until something does, an abandoned attempt
      stays `in_progress` past its deadline and the completion-rate metric
      counts it as unfinished — the exact rot design doc §9.5 warns about.
- [ ] **Nothing here has been executed.** This machine has no Node, pnpm or
      Docker (see the item-bank note, which says the same of the ENG bank). The
      SQL, the TypeScript and the tests were written against the existing
      migrations and `src/authoring` by reading them, not by running anything.
      **Treat the first `pnpm db:migrate && pnpm test` as the real review.** The
      likeliest failure points, in order: the `write_deadline_at` generated
      column (Postgres requires the expression to be immutable — `make_interval`
      and interval addition are, but this has not been executed), Prisma's
      handling of `BigInt` for `attempt.seed`, and the two concurrent
      transactions in the requirement-7 test against the default connection pool.
- [ ] **`pnpm db:drift` gains two expected drops**, on top of the ones README
      already lists: the `attempt_item_presentation` view and the
      `write_deadline_at` generated column, neither of which Prisma can model.
- [ ] **The scaled score is a linear stand-in, not the ATC's mapping.** LX-2
      names a `conversion_table_ref` per subject and none of those tables was
      supplied, so `scale()` interpolates. `attempt_result.scale_basis` records
      that every row written today is a `linear_approximation`, and a results
      view must show raw points as the headline and label anything scaled as an
      estimate. See [lx6-student-ui.md](lx6-student-ui.md).
- [ ] **The relaxation ladder** (design doc §9.4) is deferred, not foreclosed.
      `attempt.generation_notes` exists and stays empty; it is the hook. When the
      ladder is built it must be an explicit opt-in, never a fallback, so a
      silently shortened paper stays unreachable by accident.
- [ ] **`ATC_ENG_UNIFIED` carries no topic rules**, so it cannot generate a paper
      — the engine will refuse it with "has sections but no rules".
      `LX_ENG_TOPIC_WEIGHTED` has rules but is `draft` and unverified, and the
      engine refuses a non-`active` blueprint on purpose. **So there is no
      blueprint in this repository that can currently generate an English
      paper**, and there will not be until someone counts topic frequencies
      across past papers and activates it. That is the LX-2 discrepancy, not a
      gap in this ticket, but it is what stands between here and a pupil sitting
      a paper.
