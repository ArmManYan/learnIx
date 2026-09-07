# ADR-0002 — Item authoring and review as a database-enforced workflow

- **Status:** Accepted
- **Date:** 2026-08-27
- **Ticket:** LX-3
- **Deciders:** Dev A (Tech Lead)

## Context

We are writing every item ourselves. That moves the product risk: it is no longer
"can we ingest a book legally", it is **item throughput and item quality**, and
those two pull against each other. A process that guarantees quality by being
slow produces an empty bank; a process that produces volume produces items that
teach pupils the wrong thing, which is worse than no item at all.

`docs/armenian-exam-prep-platform-design.md` §10 designed for the other risk. It
assumes transcription from printed sources into a spreadsheet, a validating
importer, and a review step whose job is to check the transcription **against the
original**. Almost none of that survives contact with original authoring: there
is no original to check against, the spreadsheet's traceability columns
(`book_code`, `page`, `original_number`) are empty by construction, and the
interesting failure modes are not typos but *two defensible answers* and *a
distractor nobody would pick*.

What survives is the one rule the design doc marked non-negotiable: **a second
person, who is not the author, decides whether an item is fit for a pupil.**

LX-2 built the item bank underneath this. It enforces provenance, answer keys and
blueprint arithmetic in the database. It does not enforce anything about *status*:
today a single `UPDATE item SET status = 'approved'` is legal from any status,
from any code path, with no reviewer involved.

## Decision

Author and review as a workflow whose rules live in the database, with a CLI and
a JSON item file as the surface authors touch.

1. **`source_spec`, `author_id` and `created_from` are `NOT NULL` at INSERT**, not
   at `in_review` as LX-2 had them.
2. **`item_review`** records every decision: reviewer, decision, comment, and on a
   rejection one or more codes from a closed enum. Rows are immutable.
3. **A transition graph enforced by trigger.** `draft -> in_review -> approved`,
   `in_review -> draft`, `approved -> draft | retired`, `retired -> draft`.
   Anything else, `draft -> approved` above all, raises.
4. **An approval must be evidenced**: a deferred constraint trigger requires an
   `item_review` row with `decision = 'approved'`, `reviewer_id <> item.author_id`,
   and `created_at >= item.submitted_at`.
5. **Rejection returns the item to `draft`.** There is no `rejected` status.
6. **An approved item is frozen.** Its content and answer key cannot be edited in
   place; editing means withdrawing to `draft`, which discards the approval.
7. **A written checklist** (`docs/review-checklist.md`), versioned, with each
   reason code attached to a numbered check, and the version stored on every
   review row.

### 1. Provenance at the blank page

LX-1 established that provenance cannot be retrofitted. LX-2 acted on that by
requiring it at `in_review` — one step before a reviewer sees the item. That was
the right instinct in the wrong place. `source_spec` is not a fact about the
review; it is a fact about the writing, known before the first keystroke and
gone from memory within the week. Requiring it *later* means somebody will one
day be asked to reconstruct it, which is the exact failure LX-1 named.

Making it a `NOT NULL` column is only half of it. The other half is the template:
`pnpm item new` writes a file in which `sourceSpec` is a placeholder, and a
placeholder fails validation. There is no path from blank page to stored item
that does not pass through somebody typing which guide section they are writing
to. That is the acceptance criterion this ADR exists for.

`author_id` and `created_from` moved with it. The argument is identical, and
`author_id` in particular has to be present from the start or "the reviewer is
not the author" is unanswerable for a draft.

### 2. Enforcement in the database

Every rule above could have lived in a service layer. They are in the database
because of who else writes to it: the seed, the taxonomy importer, the generator
LX-4 will bring, a psql session at 23:00 in exam season, and whatever we build
when a non-technical editor joins and the CLI stops being enough. A rule enforced
in one service is a rule that holds until the second writer exists — and this
schema already has four.

The specific reason self-approval is a trigger and not an `if`: the person who
would bypass it is the person who wrote both the item and the bypass, at the end
of a long day, with a deadline. That is not a hypothetical; it is the normal
condition of a two-person team.

### 3. No `rejected` status

The design doc's §10.3 status model has `REJECTED` as a terminal state meaning
"unusable". We record the rejection but send the item back to `draft`.

A rejected item is not a dead item; it is an item that needs twenty minutes of
work. Terminal `REJECTED` means the fixed version is a *new* item with a new
reference and no history, and the thing we most want to be able to see — "this
one has been round twice" — is exactly what we would have destroyed. Keeping the
row and appending to `item_review` gives the author their reviewer's comment in
place, gives the queue a "rejected 2x before" flag, and gives
`item_rejection_reason_stats` a complete history.

An item that genuinely is unusable gets deleted while it is a draft. Nothing is
lost, because nothing was ever published.

### 4. Closed enum of reasons, not free text

The acceptance criterion is that rejection reasons are *queryable*, because we
want to know what we keep getting wrong. A text column would be easier to write
against and impossible to count: twenty ways to say "the long option is the
answer again" aggregate to nothing.

Each code belongs to a numbered check in the checklist, so the counts answer a
question we can act on — the top row of `pnpm review reasons` names the briefing
to give, or the automated check to write. `other` exists so a reviewer is never
stuck; `other` rising up the ranking is the signal that the list needs a new
entry.

The comment stays, and is **mandatory** on a rejection. The code says what kind of
wrong; only the comment says what to change.

### 5. Freezing approved items

Without this, everything above is decorative: submit, get approved, then edit the
stem. The item a pupil sees would not be the item anyone reviewed. Editing an
approved item is not forbidden, it is routed — `pnpm item withdraw` returns it to
`draft`, which clears `approved_at` and `submitted_at`, and the approval-evidence
check then requires a *new* review dated after the *new* submission.

## Options considered

### A. Spreadsheet + validating importer, as the design doc specifies

Rejected for original authoring, kept in mind for later. Its virtues are bulk
entry and a tool a non-technical editor already knows; both are answers to
transcription, which is not what we are doing. Its costs are specific: a
spreadsheet cell cannot hold the structure of an extended task with six claims,
it has no natural place to put a per-item review decision, and the round trip
after a rejection is a human re-finding a row. When a third person joins and
starts writing in volume, revisit — the item JSON file is a straightforward
export target.

### B. A service layer that owns the workflow, database unchanged — rejected

The conventional answer, and it would be correct if the application were the only
writer. It is not, and will not be: LX-4's generator, the seed, the importer and
psql all write to `item`. See §2.

### C. Status transitions as a table of legal edges rather than a trigger

Considered and rejected as over-engineering for six edges that change roughly
never. A `CASE` in one trigger function is readable in full in ten seconds; a
transition table is a join and a migration for every change. Revisit if the
workflow grows a role model ("who may perform which transition"), which is where
a table starts to earn its place.

### D. Approval as a stored procedure that the application must call

`lx_approve_item(item, reviewer, comment)` would enforce the same rules and
require no deferred trigger. Rejected because it enforces them only for callers
who use it: a plain `UPDATE` would still walk past. The constraint-trigger form
is enforcement; the procedure form is a convention with better ergonomics. We
took the convention too — the CLI is that procedure — but not instead.

### E. Two-of-three review, or a second reviewer for `hard` items

Rejected for now on arithmetic. With two people writing items, every review is
already the entire other half of the team. Revisit when there are four authors,
or when the rejection statistics show a category we keep getting wrong that a
single reviewer demonstrably misses.

## Consequences

**Good**

- The correct path is the shortest one: `pnpm item new` → fill in → `create` →
  `submit` → somebody else's `queue`. No step of it can be skipped, and the steps
  that could be skipped are the ones the database refuses.
- `source_spec` cannot be backfilled because it can never be absent.
- An unreviewed item cannot reach a pupil through *any* code path, including ones
  not yet written.
- Rejection reasons accumulate into a per-subject frequency table that says what
  to fix in how we author, not just in one item.
- The reviewer's attention is spent on judgement: the mechanical tells (doubled
  options, length cue, word echo, mangled Armenian) are reported by
  `pnpm review show` before they read a word.

**Bad / accepted risks**

- Test fixtures can no longer conjure an approved item in one `INSERT`. They walk
  the workflow, which is slower to write and is also the only way a test proves
  the workflow works.
- Fixing a typo in an approved item costs a full re-review. Deliberate: a typo
  fix and an answer-key change are the same `UPDATE` to the database, and telling
  them apart is exactly the judgement we are refusing to automate.
- `item_review.reasons` is an enum array, which Prisma models but cannot
  aggregate; the statistics go through a view and `$queryRaw`. Accepted — the
  view is also what makes the numbers reachable from psql.
- Two authors cannot review each other's work *and* be the only reviewers without
  a mutual-approval risk we are not addressing in code. It is a two-person team;
  the mitigation is the checklist and the fact that both people read the
  rejection statistics.
- The CLI is the whole UI. It is fine for the people writing items now and will
  not be fine for a non-technical editor; that is option A's revisit.

## Action items

- [x] Migration, triggers, views in
      `prisma/migrations/20260827090000_lx3_authoring_and_review/migration.sql`.
- [x] `docs/review-checklist.md`, versioned, with reason codes attached to checks.
- [x] Workflow integration tests in `tests/integration/authoring-workflow.test.ts`.
- [x] Widen `item.public_ref` to accept subject codes containing `_`
      (`ARM_HIST`, `ARM_LANG_LIT` were unreferenceable — see the migration §2).
- [ ] Read `pnpm review reasons` at the end of the first month of authoring and
      turn the top row into either an automated check or a change to the template.
- [ ] Revisit the spreadsheet path (option A) when a third author joins.
- [ ] Geography still has no taxonomy, so no Geography item can be authored at
      all. Unchanged by this ticket; see `docs/lx2-source-data-discrepancies.md`.
