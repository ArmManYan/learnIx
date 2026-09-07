/**
 * Every database access the attempt engine makes. Nothing else in `src/attempt`
 * imports Prisma — `generator.ts` and `scoring.ts` are pure, which is ADR-0002's
 * rule applied here and is what lets both be tested without Postgres.
 *
 * Two things in this file are load-bearing beyond the usual:
 *
 * 1. **`readPresentation` selects from `attempt_item_presentation`, a view that
 *    does not have the `answer_key` column.** Not "selects all columns except
 *    the key" — the column is not there to select. `readAnswerKeys` is the only
 *    function that touches `attempt_item.answer_key`, it is called from exactly
 *    two places (scoring and the post-submission review), and both refuse an
 *    attempt that is not `submitted`.
 *
 * 2. **The write guards are single statements.** `saveAnswer` and
 *    `claimSubmission` express "only if still open" and "only if not already
 *    submitted" as part of the same statement that writes, so there is no
 *    window between the check and the act. A check-then-write in application
 *    code would pass every test that did not run two clients at once.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import { AttemptError } from './errors.js'
import type {
  AnswerKey,
  AnswerResponse,
  AttemptStatus,
  LateWritePolicy,
  Presented,
  SubmissionReason,
} from './types.js'

type Tx = Prisma.TransactionClient
export type Db = PrismaClient | Tx

/** Prisma hands back `Decimal` for numeric columns; the views speak numbers. */
export const num = (value: Prisma.Decimal | number | string): number => Number(value)

// ---------------------------------------------------------------------------
// Identity and blueprint
// ---------------------------------------------------------------------------

export async function resolveStudent(db: Db, externalRef: string) {
  const student = await db.student.findUnique({
    where: { externalRef },
    select: { id: true, externalRef: true, displayName: true, deletedAt: true },
  })
  if (!student) {
    throw AttemptError.of(
      `no student with the reference ${externalRef}. Students are rows, not strings — add one with \`pnpm attempt students add ${externalRef}\`.`,
    )
  }
  if (student.deletedAt) {
    throw AttemptError.of(`student ${externalRef} has been deleted`)
  }
  return student
}

const blueprintForGeneration = {
  id: true,
  code: true,
  version: true,
  name: true,
  status: true,
  subjectId: true,
  durationMinutes: true,
  totalItemCount: true,
  totalPointValue: true,
  finalScaleMin: true,
  finalScaleMax: true,
  allowNegativeMarking: true,
  conversionTableRef: true,
  isVerified: true,
  lateWritePolicy: true,
  graceSeconds: true,
  subject: { select: { code: true } },
  sections: {
    orderBy: { ordinal: 'asc' },
    select: {
      id: true,
      ordinal: true,
      name: true,
      itemCount: true,
      pointValue: true,
      rules: {
        orderBy: { ordinal: 'asc' },
        select: {
          id: true,
          ordinal: true,
          topicId: true,
          includeDescendants: true,
          difficulty: true,
          format: true,
          itemCount: true,
          pointValuePerItem: true,
          topic: { select: { code: true } },
        },
      },
    },
  },
} satisfies Prisma.BlueprintSelect

export type BlueprintForGeneration = Prisma.BlueprintGetPayload<{ select: typeof blueprintForGeneration }>

/**
 * The blueprint a paper is generated from. It must be `active`: a `draft`
 * blueprint's rules are, by the repo's own convention, weights nobody has
 * verified against past papers, and `LX_ENG_TOPIC_WEIGHTED` says so in its
 * notes. Sitting a pupil on unverified weights is exactly the silent wrongness
 * this engine is supposed to refuse.
 */
export async function loadBlueprint(db: Db, code: string): Promise<BlueprintForGeneration> {
  const candidates = await db.blueprint.findMany({
    where: { code },
    orderBy: { version: 'desc' },
    select: blueprintForGeneration,
  })
  const blueprint = candidates.find((b) => b.status === 'active')
  if (!blueprint) {
    const found = candidates[0]
    throw AttemptError.of(
      found
        ? `blueprint ${code} is at ${found.status}, not active. A paper is only generated from an active blueprint — a draft's topic weights have not been verified against past papers.`
        : `no blueprint with the code ${code}`,
    )
  }
  if (blueprint.sections.length === 0) {
    throw AttemptError.of(`blueprint ${code} has no sections`)
  }
  return blueprint
}

// ---------------------------------------------------------------------------
// Selection pools
// ---------------------------------------------------------------------------

/**
 * The items one rule may draw on.
 *
 * Delegated to `lx_rule_eligible_items`, which carries the same predicate as
 * LX-2's `blueprint_rule_supply` view — `status = 'approved'`, top-level only,
 * non-blank `source_spec`, and the `include_descendants` subtree semantics. It
 * is a database function rather than a query built here so that "what counts as
 * eligible" has one definition. Re-deriving it in TypeScript is how the
 * generator and the supply view end up disagreeing about whether a rule can be
 * satisfied.
 */
export async function eligibleItemIds(db: Db, ruleId: string): Promise<string[]> {
  const rows = await db.$queryRaw<{ item_id: string }[]>`
    SELECT item_id FROM lx_rule_eligible_items(${ruleId}::uuid)
  `
  return rows.map((row) => row.item_id)
}

/**
 * Items this student has already been shown, over their last `window` attempts
 * on this blueprint.
 *
 * Attempt-based rather than day-based: the constraint is the size of the
 * approved pool, and a pool does not refill with the passage of time. A pupil
 * who sits four papers in one evening and a pupil who spreads them over a month
 * have seen exactly the same questions. See docs/lx5-attempt-engine.md.
 */
export async function recentlySeenItemIds(
  db: Db,
  studentId: string,
  blueprintId: string,
  window: number,
): Promise<Set<string>> {
  if (window <= 0) return new Set()
  const rows = await db.$queryRaw<{ item_id: string }[]>`
    SELECT DISTINCT ai.item_id
      FROM attempt_item ai
     WHERE ai.attempt_id IN (
       SELECT a.id
         FROM attempt a
        WHERE a.student_id   = ${studentId}::uuid
          AND a.blueprint_id = ${blueprintId}::uuid
        ORDER BY a.created_at DESC
        LIMIT ${window}
     )
  `
  return new Set(rows.map((row) => row.item_id))
}

const itemForSnapshot = {
  id: true,
  publicRef: true,
  format: true,
  difficulty: true,
  pointValue: true,
  stem: true,
  explanation: true,
  topicId: true,
  topic: { select: { code: true } },
  options: { orderBy: { sortOrder: 'asc' }, select: { label: true, body: true, isCorrect: true } },
  acceptedAnswers: { select: { value: true, matchMode: true, numericTolerance: true } },
  parts: {
    orderBy: { partOrdinal: 'asc' },
    select: {
      id: true,
      partOrdinal: true,
      format: true,
      pointValue: true,
      stem: true,
      explanation: true,
      topicId: true,
      topic: { select: { code: true } },
      options: { orderBy: { sortOrder: 'asc' }, select: { label: true, body: true, isCorrect: true } },
      acceptedAnswers: { select: { value: true, matchMode: true, numericTolerance: true } },
    },
  },
} satisfies Prisma.ItemSelect

export type ItemForSnapshot = Prisma.ItemGetPayload<{ select: typeof itemForSnapshot }>

export async function loadItemsForSnapshot(db: Db, ids: readonly string[]): Promise<Map<string, ItemForSnapshot>> {
  if (ids.length === 0) return new Map()
  const items = await db.item.findMany({ where: { id: { in: [...ids] } }, select: itemForSnapshot })
  return new Map(items.map((item) => [item.id, item]))
}

// ---------------------------------------------------------------------------
// Reading an attempt
// ---------------------------------------------------------------------------

export interface AttemptHeaderRow {
  id: string
  public_ref: string
  status: AttemptStatus
  student_id: string
  blueprint_code: string
  subject_code: string
  duration_minutes: number
  late_write_policy: LateWritePolicy
  grace_seconds: number
  blueprint_snapshot: unknown
  started_at: Date | null
  deadline_at: Date | null
  submitted_at: Date | null
  submission_reason: SubmissionReason | null
  created_at: Date
  /** Computed by Postgres. There is no request field a client could put a time in. */
  remaining_seconds: number | null
  server_time: Date
  write_deadline_at: Date | null
}

/**
 * The attempt header, with the clock resolved by the database.
 *
 * `remaining_seconds` is `deadline_at - now()` evaluated in Postgres on every
 * read, so resume is correct for free: an attempt fetched two hours after it
 * started reports two hours less, without anything having had to tick. The
 * application never computes elapsed time and never accepts one.
 */
export async function readAttemptHeader(db: Db, ref: string): Promise<AttemptHeaderRow> {
  const rows = await db.$queryRaw<AttemptHeaderRow[]>`
    SELECT a.id,
           a.public_ref,
           a.status,
           a.student_id,
           b.code AS blueprint_code,
           s.code AS subject_code,
           a.duration_minutes,
           a.late_write_policy,
           a.grace_seconds,
           a.blueprint_snapshot,
           a.started_at,
           a.deadline_at,
           a.submitted_at,
           a.submission_reason,
           a.created_at,
           a.write_deadline_at,
           CASE WHEN a.deadline_at IS NULL THEN NULL
                ELSE GREATEST(0, CEIL(EXTRACT(EPOCH FROM (a.deadline_at - now()))))::int
           END AS remaining_seconds,
           now() AS server_time
      FROM attempt a
      JOIN blueprint b ON b.id = a.blueprint_id
      JOIN subject   s ON s.id = a.subject_id
     WHERE a.public_ref = ${ref}
  `
  const row = rows[0]
  if (!row) throw AttemptError.of(`no attempt ${ref}`)
  return row
}

export interface PresentationRow {
  id: string
  ordinal: number
  section_ordinal: number
  point_value: string
  presented: Presented
  response: AnswerResponse | null
  flagged: boolean | null
  answered_at: Date | null
}

/**
 * The paper as the pupil may see it, plus their own saved answers.
 *
 * Reads `attempt_item_presentation`, **not** `attempt_item`. The view has no
 * `answer_key` column, so this query could not return a key even if somebody
 * added `SELECT *` to it. That is the whole design: the guarantee holds because
 * of what the view is, not because of what this function remembers not to do.
 */
export async function readPresentation(db: Db, attemptId: string): Promise<PresentationRow[]> {
  return db.$queryRaw<PresentationRow[]>`
    SELECT p.id,
           p.ordinal,
           p.section_ordinal,
           p.point_value,
           p.presented,
           ans.response,
           ans.flagged,
           ans.answered_at
      FROM attempt_item_presentation p
      LEFT JOIN attempt_answer ans ON ans.attempt_item_id = p.id
     WHERE p.attempt_id = ${attemptId}::uuid
     ORDER BY p.ordinal
  `
}

export interface AnswerKeyRow {
  id: string
  ordinal: number
  topic_id: string
  point_value: string
  answer_key: AnswerKey
  response: AnswerResponse | null
}

/**
 * The keys. The only reader of `attempt_item.answer_key` in the codebase.
 *
 * Callers must have established that the attempt is `submitted` first — this
 * function does not check, because a scoring pass legitimately runs during the
 * transaction that performs the submission, when the status has been claimed
 * but the caller is still inside it.
 */
export async function readAnswerKeys(db: Db, attemptId: string): Promise<AnswerKeyRow[]> {
  return db.$queryRaw<AnswerKeyRow[]>`
    SELECT ai.id,
           ai.ordinal,
           ai.topic_id,
           ai.point_value,
           ai.answer_key,
           ans.response
      FROM attempt_item ai
      LEFT JOIN attempt_answer ans ON ans.attempt_item_id = ai.id
     WHERE ai.attempt_id = ${attemptId}::uuid
     ORDER BY ai.ordinal
  `
}

/** Resolve an ordinal to the attempt_item it names. */
export async function findAttemptItemByOrdinal(
  db: Db,
  attemptId: string,
  ordinal: number,
): Promise<{ id: string; presented: Presented } | null> {
  const rows = await db.$queryRaw<{ id: string; presented: Presented }[]>`
    SELECT id, presented
      FROM attempt_item_presentation
     WHERE attempt_id = ${attemptId}::uuid AND ordinal = ${ordinal}
  `
  return rows[0] ?? null
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Save one answer, or refuse. One statement.
 *
 * The `WHERE` carries both rules that could make the write illegal — the
 * attempt is not open, or the write window has closed — so there is no moment
 * between deciding and doing. `write_deadline_at` is the generated column that
 * defines the window once for both this guard and the submit guard.
 *
 * Returns null when nothing was written, and the caller then re-reads to say
 * *why*. That extra read is on the failure path only, where an accurate message
 * is worth a round trip.
 */
export async function saveAnswerGuarded(
  db: Db,
  attemptItemId: string,
  response: AnswerResponse,
  flagged: boolean,
): Promise<Date | null> {
  const rows = await db.$queryRaw<{ answered_at: Date }[]>`
    INSERT INTO attempt_answer (attempt_item_id, response, flagged, answered_at)
    SELECT ai.id, ${JSON.stringify(response)}::jsonb, ${flagged}::boolean, now()
      FROM attempt_item ai
      JOIN attempt a ON a.id = ai.attempt_id
     WHERE ai.id = ${attemptItemId}::uuid
       AND a.status = 'in_progress'
       AND now() <= a.write_deadline_at
    ON CONFLICT (attempt_item_id) DO UPDATE
       SET response    = EXCLUDED.response,
           flagged     = EXCLUDED.flagged,
           answered_at = now()
    RETURNING answered_at
  `
  return rows[0]?.answered_at ?? null
}

/**
 * Claim the right to score this attempt. The concurrency control, and the only
 * one — everything else is belt and braces.
 *
 * `WHERE status = 'in_progress'` inside the UPDATE means Postgres takes the row
 * lock and then re-evaluates the predicate against the committed row. Two
 * concurrent submits therefore serialise: the first updates one row, the second
 * blocks, wakes to find `submitted`, and updates none. Returning zero rows is
 * not an error, it is the answer — the caller re-reads the result the winner
 * wrote and returns that.
 *
 * The caller must hold this inside the same transaction as the scoring write,
 * so that a loser unblocking is guaranteed to find a committed result rather
 * than a claimed-but-unscored attempt.
 */
export async function claimSubmission(
  db: Db,
  attemptId: string,
  reason: SubmissionReason,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE attempt
       SET status = 'submitted',
           submission_reason = ${reason}::attempt_submission_reason
     WHERE id = ${attemptId}::uuid
       AND status = 'in_progress'
    RETURNING id
  `
  return rows.length === 1
}

/**
 * The same claim, additionally refusing a submission that arrives too late.
 *
 * A pupil pressing "submit" after the bell and a pupil who closed the tab an
 * hour ago are different events and get different answers: this one is refused,
 * the other is auto-submitted by the sweeper (which uses `claimSubmission`
 * above, without the deadline predicate — that is the whole difference between
 * them). See docs/lx5-attempt-engine.md.
 *
 * The deadline is part of the same statement that writes, for the same reason
 * the answer guard is: a read-then-write would let a request that was in time
 * when it was checked commit after the window closed.
 */
export async function claimSubmissionBeforeDeadline(db: Db, attemptId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE attempt
       SET status = 'submitted',
           submission_reason = 'student'::attempt_submission_reason
     WHERE id = ${attemptId}::uuid
       AND status = 'in_progress'
       AND now() <= write_deadline_at
    RETURNING id
  `
  return rows.length === 1
}

/** Start the clock. The trigger writes started_at and deadline_at, not this. */
export async function startClock(db: Db, attemptId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE attempt
       SET status = 'in_progress'
     WHERE id = ${attemptId}::uuid
       AND status = 'generated'
    RETURNING id
  `
  return rows.length === 1
}

/** Attempts whose deadline has passed and which nobody has closed. */
export async function expiredAttemptIds(db: Db): Promise<{ id: string; public_ref: string }[]> {
  return db.$queryRaw<{ id: string; public_ref: string }[]>`
    SELECT id, public_ref
      FROM attempt
     WHERE status = 'in_progress'
       AND deadline_at < now()
     ORDER BY deadline_at
  `
}

export async function nextAttemptRef(db: Db): Promise<string> {
  const rows = await db.$queryRaw<{ ref: string }[]>`SELECT lx_next_attempt_ref() AS ref`
  const ref = rows[0]?.ref
  if (!ref) throw AttemptError.of('the database did not return an attempt reference')
  return ref
}
