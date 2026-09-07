/**
 * The review checklist, in the form the tooling needs it.
 *
 * docs/review-checklist.md is the long form — what each check means, how to
 * apply it, and the examples. This file holds the short form so that `pnpm
 * review show` can put the checklist in front of the reviewer at the moment
 * they are deciding, and so that every rejection reason is provably attached to
 * a check.
 *
 * Changing the checks here means changing docs/review-checklist.md and bumping
 * CHECKLIST_VERSION in the same commit. The version is stored on every review
 * row: when the checklist gains a check, that column is how we find the items
 * nobody ever looked at for it.
 */

import type { ItemRejectionReason } from '@prisma/client'

export const CHECKLIST_VERSION = '2026-08-27'

export interface Check {
  readonly n: number
  readonly title: string
  /** The question the reviewer actually answers. */
  readonly ask: string
  /** The reason codes a failure of this check is recorded as. */
  readonly reasons: readonly ItemRejectionReason[]
}

export const CHECKLIST: readonly Check[] = [
  {
    n: 1,
    title: 'Exactly one defensible correct answer',
    ask: 'Could a well-prepared pupil argue that a second option is also correct, or that the keyed one is not? Work the item yourself before looking at the key.',
    reasons: ['multiple_defensible_answers', 'keyed_answer_wrong'],
  },
  {
    n: 2,
    title: 'Plausible distractors',
    ask: 'Is every wrong option something a pupil who misunderstood the topic would actually choose? A distractor nobody picks is a wasted option and makes the item easier than its rating.',
    reasons: ['implausible_distractor'],
  },
  {
    n: 3,
    title: 'The answer is not inferable from the question itself',
    ask: 'Cover the options: is the answer still a matter of knowing the topic? Check grammatical agreement with the stem, absolutes ("always", "never"), repeated stem wording in the key, and option length — the longest, most qualified option must not be the correct one by habit.',
    reasons: ['cued_by_wording', 'cued_by_option_length'],
  },
  {
    n: 4,
    title: 'Difficulty rating sanity-checked',
    ask: 'Would a pupil at the level this item is rated for get it right? easy = most prepared pupils; medium = pupils who have studied this topic; hard = pupils who can combine two ideas. Rate the item, not the topic.',
    reasons: ['difficulty_misrated'],
  },
  {
    n: 5,
    title: 'Matches the stated guide section',
    ask: 'Open the section named in source_spec. Is this item testing what that section covers, at the depth it covers it — and is the topic node the right one?',
    reasons: ['outside_stated_guide_section'],
  },
  {
    n: 6,
    title: 'It says what it means',
    ask: 'Read the stem as a tired 17-year-old would. Is it unambiguous, factually right, and correct Armenian? Units, notation and diagrams referenced but not present all count here.',
    reasons: ['stem_ambiguous', 'factual_error', 'language_or_typography'],
  },
  {
    n: 7,
    title: 'We do not already have it',
    ask: 'Search the bank for the same topic and difficulty. A near-duplicate is worse than a missing item: it makes a practice test repeat itself.',
    reasons: ['duplicate_item'],
  },
] as const

export const REJECTION_REASONS: readonly ItemRejectionReason[] = [
  ...CHECKLIST.flatMap((c) => c.reasons),
  'other',
]

export function checkForReason(reason: ItemRejectionReason): Check | undefined {
  return CHECKLIST.find((c) => c.reasons.includes(reason))
}

/** The checklist as the CLI prints it. */
export function renderChecklist(): string {
  const lines = [`Review checklist (version ${CHECKLIST_VERSION}) — docs/review-checklist.md`, '']
  for (const check of CHECKLIST) {
    lines.push(`  ${check.n}. ${check.title}`)
    lines.push(`     ${check.ask}`)
    lines.push(`     reject with: ${check.reasons.join(', ')}`)
    lines.push('')
  }
  lines.push('  Anything else: reject with `other` and say in the comment what the reason')
  lines.push('  code should have been called.')
  return lines.join('\n')
}
