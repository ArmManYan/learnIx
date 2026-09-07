/**
 * The reviewer's half of the workflow: queue -> read -> approve or reject.
 *
 * Two rules are worth stating because they are not obvious from the code:
 *
 *   1. The review row is written *before* the item transitions. The guard on
 *      item_review reads item.status and insists it is still `in_review`, which
 *      makes the order deterministic and means a half-finished approval leaves
 *      no review row behind.
 *
 *   2. Nothing here checks that the reviewer is not the author. That check lives
 *      in the database, where it also applies to the psql session and the
 *      script somebody writes next year.
 */

import type { ItemRejectionReason, Prisma, PrismaClient } from '@prisma/client'
import { CHECKLIST_VERSION } from './checklist.js'
import { AuthoringError } from './errors.js'
import { findItem } from './items.js'

type Tx = Prisma.TransactionClient

async function reviewer(tx: Tx, email: string) {
  const person = await tx.contentAuthor.findUnique({
    where: { email },
    select: { id: true, displayName: true, isActive: true },
  })
  if (!person) throw AuthoringError.of(`no content author with the email ${email}`)
  if (!person.isActive) throw AuthoringError.of(`${person.displayName} is not an active content author`)
  return person
}

export interface QueueEntry {
  publicRef: string
  subjectCode: string
  topicCode: string
  format: string
  difficulty: string
  authorName: string
  submittedAt: Date | null
  priorRejections: number
}

/**
 * What is waiting, oldest first, minus anything the reviewer wrote themselves —
 * a queue that shows you items you are not allowed to act on is a queue you
 * stop reading.
 */
export async function reviewQueue(
  prisma: PrismaClient,
  options: { reviewerEmail?: string | undefined; subject?: string | undefined } = {},
): Promise<QueueEntry[]> {
  const person = options.reviewerEmail
    ? await prisma.contentAuthor.findUnique({
        where: { email: options.reviewerEmail },
        select: { id: true },
      })
    : null

  const items = await prisma.item.findMany({
    where: {
      status: 'in_review',
      parentItemId: null,
      ...(person ? { NOT: { authorId: person.id } } : {}),
      ...(options.subject ? { subject: { code: options.subject } } : {}),
    },
    orderBy: { submittedAt: 'asc' },
    include: {
      subject: { select: { code: true } },
      topic: { select: { code: true } },
      author: { select: { displayName: true } },
    },
  })

  const rejections = await prisma.itemReview.groupBy({
    by: ['itemId'],
    where: { decision: 'rejected', itemId: { in: items.map((i) => i.id) } },
    _count: { _all: true },
  })
  const rejectedCount = new Map(rejections.map((r) => [r.itemId, r._count._all]))

  return items.map((item) => ({
    publicRef: item.publicRef,
    subjectCode: item.subject.code,
    topicCode: item.topic.code,
    format: item.format,
    difficulty: item.difficulty,
    authorName: item.author.displayName,
    submittedAt: item.submittedAt,
    priorRejections: rejectedCount.get(item.id) ?? 0,
  }))
}

export interface Decision {
  publicRef: string
  reviewerEmail: string
  comment?: string | undefined
}

export interface Rejection extends Decision {
  reasons: ItemRejectionReason[]
  comment: string
}

/**
 * in_review -> approved, with the review row that justifies it. The database
 * refuses the transition unless such a row exists, was written by somebody other
 * than the author, and post-dates this submission.
 */
export async function approve(prisma: PrismaClient, decision: Decision): Promise<void> {
  const item = await findItem(prisma, decision.publicRef)
  if (item.status !== 'in_review') {
    throw AuthoringError.of(
      `item ${item.publicRef} is at ${item.status}; only an item at in_review can be approved`,
    )
  }

  await prisma.$transaction(async (tx) => {
    const person = await reviewer(tx, decision.reviewerEmail)
    await tx.itemReview.create({
      data: {
        itemId: item.id,
        reviewerId: person.id,
        decision: 'approved',
        comment: decision.comment ?? null,
        checklistVersion: CHECKLIST_VERSION,
      },
    })
    await tx.item.update({ where: { id: item.id }, data: { status: 'approved' } })
    await tx.item.updateMany({ where: { parentItemId: item.id }, data: { status: 'approved' } })
  })
}

/**
 * in_review -> draft, with the reasons recorded. Rejection sends the item back
 * to its author rather than to a terminal status: the item we want is the one
 * this will become after two more passes, and a `rejected` status would have
 * made the second pass a new item with no history.
 */
export async function reject(prisma: PrismaClient, rejection: Rejection): Promise<void> {
  const item = await findItem(prisma, rejection.publicRef)
  if (item.status !== 'in_review') {
    throw AuthoringError.of(
      `item ${item.publicRef} is at ${item.status}; only an item at in_review can be rejected`,
    )
  }

  const reasons = [...new Set(rejection.reasons)]
  if (reasons.length === 0) {
    throw AuthoringError.of('a rejection needs at least one reason code — see docs/review-checklist.md')
  }
  if (rejection.comment.trim() === '') {
    throw AuthoringError.of(
      'a rejection needs a comment. The reason code says what kind of wrong; only the comment says what to change.',
    )
  }

  await prisma.$transaction(async (tx) => {
    const person = await reviewer(tx, rejection.reviewerEmail)
    await tx.itemReview.create({
      data: {
        itemId: item.id,
        reviewerId: person.id,
        decision: 'rejected',
        comment: rejection.comment.trim(),
        reasons,
        checklistVersion: CHECKLIST_VERSION,
      },
    })
    await tx.item.update({ where: { id: item.id }, data: { status: 'draft' } })
    await tx.item.updateMany({ where: { parentItemId: item.id }, data: { status: 'draft' } })
  })
}

export interface ReasonCount {
  subjectCode: string | null
  reason: ItemRejectionReason
  rejectionCount: number
  itemsAffected: number
  lastSeen: Date
}

/**
 * What we keep getting wrong. Reads the view rather than the table so that the
 * number in the terminal and the number somebody gets from psql are the same
 * number.
 */
export async function rejectionReasons(
  prisma: PrismaClient,
  options: { subject?: string | undefined; since?: Date | undefined } = {},
): Promise<ReasonCount[]> {
  if (options.since) {
    // The view has no time filter; a windowed question goes to the table with
    // the same shape of answer.
    return prisma.$queryRaw<ReasonCount[]>`
      SELECT s.code                    AS "subjectCode",
             reason,
             count(*)::int             AS "rejectionCount",
             count(DISTINCT r.item_id)::int AS "itemsAffected",
             max(r.created_at)         AS "lastSeen"
        FROM item_review r
        JOIN item i    ON i.id = r.item_id
        JOIN subject s ON s.id = i.subject_id
        CROSS JOIN LATERAL unnest(r.reasons) AS unnested(reason)
       WHERE r.decision = 'rejected'
         AND r.created_at >= ${options.since}
         AND (${options.subject ?? null}::text IS NULL OR s.code = ${options.subject ?? null}::text)
       GROUP BY s.code, reason
       ORDER BY count(*) DESC, reason
    `
  }

  return prisma.$queryRaw<ReasonCount[]>`
    SELECT subject_code     AS "subjectCode",
           reason,
           rejection_count::int AS "rejectionCount",
           items_affected::int  AS "itemsAffected",
           last_seen        AS "lastSeen"
      FROM item_rejection_reason_stats
     WHERE (${options.subject ?? null}::text IS NULL OR subject_code = ${options.subject ?? null}::text)
     ORDER BY rejection_count DESC, reason
  `
}

export interface KeyBalance {
  subjectCode: string
  label: string
  itemCount: number
}

/**
 * How often each option label is the correct one. Not a per-item property, so
 * not a checklist item — but a bank where Բ is right 40% of the time is a bank a
 * pupil can guess at, and this is the only place the skew is visible.
 */
export async function keyBalance(
  prisma: PrismaClient,
  options: { subject?: string | undefined } = {},
): Promise<KeyBalance[]> {
  return prisma.$queryRaw<KeyBalance[]>`
    SELECT s.code AS "subjectCode", o.label, count(*)::int AS "itemCount"
      FROM item_option o
      JOIN item i    ON i.id = o.item_id
      JOIN subject s ON s.id = i.subject_id
     WHERE o.is_correct
       AND i.status IN ('in_review', 'approved')
       AND (${options.subject ?? null}::text IS NULL OR s.code = ${options.subject ?? null}::text)
     GROUP BY s.code, o.label
     ORDER BY s.code, count(*) DESC
  `
}
