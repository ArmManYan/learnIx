/**
 * The author's half of the workflow: blank page -> draft -> in_review.
 *
 * Every status change here is a plain UPDATE that the database's transition
 * trigger either allows or refuses. This module never decides whether a
 * transition is legal — it cannot, because a psql session would not ask it. It
 * decides what is *convenient*, and the database decides what is *possible*.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthoringError } from './errors.js'
import { resolvePart, type ItemInput } from './input.js'
import { blocking, preflight, type Finding, type PreflightItem } from './preflight.js'

type Tx = Prisma.TransactionClient
type Db = PrismaClient | Tx

export interface CreatedItem {
  id: string
  publicRef: string
  findings: Finding[]
}

async function resolveAuthor(tx: Tx, email: string) {
  const author = await tx.contentAuthor.findUnique({
    where: { email },
    select: { id: true, displayName: true, isActive: true },
  })
  if (!author) {
    throw AuthoringError.of(
      `no content author with the email ${email}. Add them to content_author first — an item's author is a real row, not a string.`,
    )
  }
  if (!author.isActive) {
    throw AuthoringError.of(`${author.displayName} (${email}) is not an active content author`)
  }
  return author
}

async function resolveSubject(tx: Tx, code: string) {
  const subject = await tx.subject.findUnique({ where: { code }, select: { id: true, code: true } })
  if (!subject) throw AuthoringError.of(`no subject with the code ${code}; run pnpm db:seed`)
  return subject
}

async function resolveTopic(tx: Tx, subjectId: string, subjectCode: string, code: string) {
  const topic = await tx.topic.findUnique({
    where: { subjectId_code: { subjectId, code } },
    select: { id: true },
  })
  if (!topic) {
    throw AuthoringError.of(
      `${subjectCode} has no topic ${code}. \`pnpm item topics ${subjectCode}\` lists the taxonomy; the code has to be one of those, not a description.`,
    )
  }
  return topic
}

async function nextRef(tx: Tx, subjectId: string): Promise<string> {
  const rows = await tx.$queryRaw<{ ref: string }[]>`SELECT lx_next_item_ref(${subjectId}::uuid) AS ref`
  const ref = rows[0]?.ref
  if (!ref) throw AuthoringError.of('the database did not return an item reference')
  return ref
}

/** Options, accepted answers and parts, for an item row that already exists. */
async function writeChildren(
  tx: Tx,
  item: { id: string; publicRef: string; subjectId: string; authorId: string },
  subjectCode: string,
  input: ItemInput,
): Promise<void> {
  for (const [index, option] of (input.options ?? []).entries()) {
    await tx.itemOption.create({
      data: {
        itemId: item.id,
        label: option.label,
        body: option.body,
        isCorrect: option.isCorrect,
        sortOrder: index + 1,
      },
    })
  }

  for (const answer of input.acceptedAnswers ?? []) {
    await tx.itemAcceptedAnswer.create({
      data: {
        itemId: item.id,
        value: answer.value,
        matchMode: answer.matchMode,
        numericTolerance: answer.numericTolerance ?? null,
        unit: answer.unit ?? null,
        isPrimary: answer.isPrimary,
        note: answer.note ?? null,
      },
    })
  }

  for (const [index, raw] of (input.parts ?? []).entries()) {
    const part = resolvePart(input, raw)
    const topic = await resolveTopic(tx, item.subjectId, subjectCode, part.topic)
    const ordinal = index + 1
    const created = await tx.item.create({
      data: {
        publicRef: `${item.publicRef}-P${String(ordinal).padStart(2, '0')}`,
        subjectId: item.subjectId,
        topicId: topic.id,
        parentItemId: item.id,
        partOrdinal: ordinal,
        format: part.format,
        difficulty: part.difficulty,
        pointValue: part.pointValue,
        stem: part.stem,
        explanation: part.explanation ?? null,
        sourceSpec: part.sourceSpec,
        authorId: item.authorId,
        createdFrom: input.createdFrom,
        createdFromRef: input.createdFromRef ?? null,
      },
      select: { id: true },
    })

    for (const [optionIndex, option] of (part.options ?? []).entries()) {
      await tx.itemOption.create({
        data: {
          itemId: created.id,
          label: option.label,
          body: option.body,
          isCorrect: option.isCorrect,
          sortOrder: optionIndex + 1,
        },
      })
    }

    for (const answer of part.acceptedAnswers ?? []) {
      await tx.itemAcceptedAnswer.create({
        data: {
          itemId: created.id,
          value: answer.value,
          matchMode: answer.matchMode,
          numericTolerance: answer.numericTolerance ?? null,
          unit: answer.unit ?? null,
          isPrimary: answer.isPrimary,
          note: answer.note ?? null,
        },
      })
    }
  }
}

/** Creates a draft. The item is never born at any other status; the database refuses it. */
export async function createDraft(
  prisma: PrismaClient,
  input: ItemInput,
  authorEmail: string,
): Promise<CreatedItem> {
  const findings = preflight(inputAsPreflight(input))
  const errors = blocking(findings)
  if (errors.length > 0) throw new AuthoringError(errors.map((f) => f.message))

  return prisma.$transaction(async (tx) => {
    const author = await resolveAuthor(tx, authorEmail)
    const subject = await resolveSubject(tx, input.subject)
    const topic = await resolveTopic(tx, subject.id, subject.code, input.topic)
    const publicRef = await nextRef(tx, subject.id)

    const item = await tx.item.create({
      data: {
        publicRef,
        subjectId: subject.id,
        topicId: topic.id,
        format: input.format,
        difficulty: input.difficulty,
        pointValue: input.pointValue,
        stem: input.stem,
        explanation: input.explanation ?? null,
        sourceSpec: input.sourceSpec,
        authorId: author.id,
        createdFrom: input.createdFrom,
        createdFromRef: input.createdFromRef ?? null,
      },
      select: { id: true, publicRef: true, subjectId: true, authorId: true },
    })

    await writeChildren(tx, item, subject.code, input)
    return { id: item.id, publicRef: item.publicRef, findings }
  })
}

/**
 * Rewrites a draft in place from the same document it was created from — the
 * path back from a rejection. The reference and the review history survive,
 * which is the point: an item that has been rejected twice should be visibly an
 * item that has been rejected twice.
 */
export async function replaceDraft(
  prisma: PrismaClient,
  publicRef: string,
  input: ItemInput,
  authorEmail: string,
): Promise<CreatedItem> {
  const findings = preflight(inputAsPreflight(input))
  const errors = blocking(findings)
  if (errors.length > 0) throw new AuthoringError(errors.map((f) => f.message))

  return prisma.$transaction(async (tx) => {
    const existing = await tx.item.findUnique({
      where: { publicRef },
      select: { id: true, publicRef: true, status: true, subjectId: true, authorId: true, subject: { select: { code: true } } },
    })
    if (!existing) throw AuthoringError.of(`no item ${publicRef}`)
    if (existing.status !== 'draft') {
      throw AuthoringError.of(
        `item ${publicRef} is at ${existing.status}, not draft. Withdraw it first (\`pnpm item withdraw ${publicRef}\`); it will then need review again.`,
      )
    }
    if (existing.subject.code !== input.subject) {
      throw AuthoringError.of(
        `item ${publicRef} belongs to ${existing.subject.code}; the reference encodes the subject, so write a new item rather than moving this one`,
      )
    }

    const author = await resolveAuthor(tx, authorEmail)
    const topic = await resolveTopic(tx, existing.subjectId, existing.subject.code, input.topic)

    await tx.itemOption.deleteMany({ where: { itemId: existing.id } })
    await tx.itemAcceptedAnswer.deleteMany({ where: { itemId: existing.id } })
    await tx.item.deleteMany({ where: { parentItemId: existing.id } })

    await tx.item.update({
      where: { id: existing.id },
      data: {
        topicId: topic.id,
        format: input.format,
        difficulty: input.difficulty,
        pointValue: input.pointValue,
        stem: input.stem,
        explanation: input.explanation ?? null,
        sourceSpec: input.sourceSpec,
        authorId: author.id,
        createdFrom: input.createdFrom,
        createdFromRef: input.createdFromRef ?? null,
      },
    })

    await writeChildren(
      tx,
      { id: existing.id, publicRef: existing.publicRef, subjectId: existing.subjectId, authorId: author.id },
      existing.subject.code,
      input,
    )

    return { id: existing.id, publicRef: existing.publicRef, findings }
  })
}

export const itemDetail = {
  subject: { select: { code: true } },
  topic: { select: { code: true, nameHy: true, path: true } },
  author: { select: { displayName: true, email: true } },
  options: { orderBy: { sortOrder: 'asc' } },
  acceptedAnswers: { orderBy: { value: 'asc' } },
  parts: {
    orderBy: { partOrdinal: 'asc' },
    include: {
      topic: { select: { code: true } },
      options: { orderBy: { sortOrder: 'asc' } },
      acceptedAnswers: { orderBy: { value: 'asc' } },
    },
  },
  reviews: {
    orderBy: { createdAt: 'desc' },
    include: { reviewer: { select: { displayName: true, email: true } } },
  },
} satisfies Prisma.ItemInclude

export type ItemDetail = Prisma.ItemGetPayload<{ include: typeof itemDetail }>

export async function findItem(db: Db, publicRef: string): Promise<ItemDetail> {
  const item = await db.item.findUnique({ where: { publicRef }, include: itemDetail })
  if (!item) throw AuthoringError.of(`no item ${publicRef}`)
  return item
}

function inputAsPreflight(input: ItemInput): PreflightItem {
  return {
    format: input.format,
    difficulty: input.difficulty,
    stem: input.stem,
    explanation: input.explanation ?? null,
    options: input.options?.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
    parts: input.parts?.map((raw) => {
      const part = resolvePart(input, raw)
      return {
        format: part.format,
        difficulty: part.difficulty,
        stem: part.stem,
        explanation: part.explanation ?? null,
        options: part.options?.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
      }
    }),
  }
}

/** The stored item in the shape the mechanical checks want. */
export function storedAsPreflight(item: ItemDetail): PreflightItem {
  return {
    format: item.format,
    difficulty: item.difficulty,
    stem: item.stem,
    explanation: item.explanation,
    options: item.options.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
    parts: item.parts.map((part) => ({
      format: part.format,
      difficulty: part.difficulty,
      stem: part.stem,
      explanation: part.explanation,
      options: part.options.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
    })),
  }
}

/** A task and its claims always move together. */
async function setStatus(tx: Tx, itemId: string, status: 'draft' | 'in_review' | 'approved' | 'retired') {
  await tx.item.update({ where: { id: itemId }, data: { status } })
  await tx.item.updateMany({ where: { parentItemId: itemId }, data: { status } })
}

export interface SubmitResult {
  publicRef: string
  findings: Finding[]
}

/**
 * draft -> in_review. Runs the mechanical checks first: a reviewer's attention
 * is the scarce resource and should not be spent on a doubled option.
 */
export async function submitForReview(prisma: PrismaClient, publicRef: string): Promise<SubmitResult> {
  const item = await findItem(prisma, publicRef)
  if (item.parentItemId) {
    throw AuthoringError.of(`${publicRef} is a part; submit its parent task instead`)
  }
  if (item.status !== 'draft') {
    throw AuthoringError.of(
      item.status === 'in_review'
        ? `${publicRef} is already in review — it is somebody else's now`
        : `${publicRef} is at ${item.status}; only a draft can be submitted`,
    )
  }

  const findings = preflight(storedAsPreflight(item))
  const errors = blocking(findings)
  if (errors.length > 0) {
    throw new AuthoringError([
      `${publicRef} cannot be submitted:`,
      ...errors.map((f) => `${f.code}: ${f.message}`),
    ])
  }

  await prisma.$transaction(async (tx) => setStatus(tx, item.id, 'in_review'))
  return { publicRef, findings }
}

/**
 * Back to the author without a review decision — the author's own "not yet", and
 * the route to editing an approved item. Both directions are the same UPDATE;
 * the database knows which ones are legal.
 */
export async function withdraw(prisma: PrismaClient, publicRef: string): Promise<void> {
  const item = await findItem(prisma, publicRef)
  await prisma.$transaction(async (tx) => setStatus(tx, item.id, 'draft'))
}

/** approved -> retired. Withdrawn from the pool; historical attempts still render. */
export async function retire(prisma: PrismaClient, publicRef: string): Promise<void> {
  const item = await findItem(prisma, publicRef)
  await prisma.$transaction(async (tx) => setStatus(tx, item.id, 'retired'))
}
