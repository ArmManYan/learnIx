/**
 * Terminal rendering. Plain text on purpose: the reviewer's job is to read the
 * item the way a pupil will, and anything decorative gets in the way of that.
 */

import { checkForReason } from './checklist.js'
import type { ItemDetail } from './items.js'
import type { QueueEntry, ReasonCount } from './review.js'

const pad = (s: string, width: number) => s.padEnd(width, ' ')

function renderOptions(options: ItemDetail['options'], indent = '  '): string[] {
  return options.map(
    (option) => `${indent}${option.isCorrect ? '*' : ' '} ${option.label}. ${option.body}`,
  )
}

/** The item as the reviewer reads it. The key is marked with `*`. */
export function renderItem(item: ItemDetail): string {
  const lines = [
    `${item.publicRef}  [${item.status}]  ${item.subject.code} / ${item.topic.code}  ${item.format}  ${item.difficulty}  ${item.pointValue.toString()}pt`,
    `author      ${item.author.displayName} <${item.author.email}>`,
    `source_spec ${item.sourceSpec}`,
    `origin      ${item.createdFrom}${item.createdFromRef ? ` — ${item.createdFromRef}` : ''}`,
    `topic       ${item.topic.path} ${item.topic.nameHy}`,
  ]

  if (item.submittedAt) lines.push(`submitted   ${item.submittedAt.toISOString()}`)
  if (item.approvedAt) lines.push(`approved    ${item.approvedAt.toISOString()}`)
  if (item.retiredAt) lines.push(`retired     ${item.retiredAt.toISOString()}`)

  lines.push('', item.stem, '')
  lines.push(...renderOptions(item.options))

  for (const answer of item.acceptedAnswers) {
    const extras = [
      answer.matchMode,
      answer.numericTolerance ? `±${answer.numericTolerance.toString()}` : null,
      answer.unit,
      answer.isPrimary ? 'primary' : null,
    ].filter(Boolean)
    lines.push(`  = ${answer.value}  (${extras.join(', ')})`)
  }

  for (const part of item.parts) {
    lines.push('', `  part ${part.partOrdinal ?? '?'} — ${part.topic.code}  ${part.format}  ${part.pointValue.toString()}pt`)
    lines.push(`  ${part.stem}`)
    lines.push(...renderOptions(part.options, '    '))
    for (const answer of part.acceptedAnswers) lines.push(`    = ${answer.value}`)
  }

  if (item.explanation) lines.push('', `explanation: ${item.explanation}`)

  return lines.join('\n')
}

/** The item's review history — the part an author reads before rewriting. */
export function renderHistory(item: ItemDetail): string {
  if (item.reviews.length === 0) return '  (never reviewed)'
  return item.reviews
    .map((review) => {
      const head = `  ${review.createdAt.toISOString()}  ${review.decision.toUpperCase()}  ${review.reviewer.displayName}  (checklist ${review.checklistVersion})`
      const reasons =
        review.reasons.length > 0
          ? `\n    reasons: ${review.reasons
              .map((r) => {
                const check = checkForReason(r)
                return check ? `${r} (check ${check.n})` : r
              })
              .join(', ')}`
          : ''
      const comment = review.comment ? `\n    ${review.comment}` : ''
      return head + reasons + comment
    })
    .join('\n')
}

export function renderQueue(entries: QueueEntry[]): string {
  if (entries.length === 0) return '  (nothing waiting)'
  const header = `  ${pad('REF', 18)}${pad('SUBJECT', 14)}${pad('TOPIC', 20)}${pad('FMT', 14)}${pad('DIFF', 8)}${pad('AUTHOR', 22)}WAITING SINCE`
  const rows = entries.map((entry) => {
    const flag = entry.priorRejections > 0 ? ` (rejected ${entry.priorRejections}x before)` : ''
    return `  ${pad(entry.publicRef, 18)}${pad(entry.subjectCode, 14)}${pad(entry.topicCode, 20)}${pad(entry.format, 14)}${pad(entry.difficulty, 8)}${pad(entry.authorName, 22)}${entry.submittedAt?.toISOString() ?? '—'}${flag}`
  })
  return [header, ...rows].join('\n')
}

export function renderReasonCounts(counts: ReasonCount[]): string {
  if (counts.length === 0) return '  (no rejections recorded)'
  const header = `  ${pad('SUBJECT', 14)}${pad('REASON', 32)}${pad('N', 6)}${pad('ITEMS', 7)}LAST SEEN`
  const rows = counts.map((row) => {
    const check = checkForReason(row.reason)
    const reason = check ? `${row.reason} (${check.n})` : row.reason
    return `  ${pad(row.subjectCode ?? '—', 14)}${pad(reason, 32)}${pad(String(row.rejectionCount), 6)}${pad(String(row.itemsAffected), 7)}${new Date(row.lastSeen).toISOString().slice(0, 10)}`
  })
  return [header, ...rows].join('\n')
}
