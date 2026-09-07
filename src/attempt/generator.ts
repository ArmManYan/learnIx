/**
 * Choosing a paper's items, and splitting each one into what the pupil sees and
 * what only the server sees.
 *
 * Pure: no Prisma, no clock, no I/O. The repository hands it the pools and it
 * hands back a plan. That is what makes the interesting cases — a depleted node,
 * a pupil who has seen everything — testable without a database, and it is the
 * same split `src/authoring/preflight.ts` uses.
 */

import { AttemptGenerationError, type RuleShortfall } from './errors.js'
import { sample, shuffle, type Rng } from './random.js'
import type {
  AcceptedAnswerKey,
  AnswerKey,
  ItemFormat,
  MatchMode,
  PartFormat,
  PartKey,
  Presented,
  PresentedOption,
  PresentedPart,
} from './types.js'

/**
 * How far back "recently seen" reaches, in attempts on the same blueprint.
 *
 * Three, and the number is arithmetic rather than taste. The ENG bank was
 * authored to exactly 3x every blueprint rule, so with hard exclusion of
 * everything a pupil has already been shown:
 *
 *   | Attempt | ENG_READ_MAIN easy pool (6) | Result             |
 *   |---------|-----------------------------|--------------------|
 *   | 1st     | 6 available, take 2         | ok                 |
 *   | 2nd     | 4 available, take 2         | ok                 |
 *   | 3rd     | 2 available, take 2         | ok                 |
 *   | 4th     | 0 available, need 2         | generation fails   |
 *
 * A window wider than 3 buys nothing — the pool is exhausted at 3 regardless —
 * and a window narrower than 3 starts repeating questions while unseen ones are
 * still available, which is the one thing the exclusion exists to prevent.
 *
 * It is attempt-based and not day-based because the constraint is the size of
 * the approved pool, and a pool does not refill with the passage of time. "Last
 * 30 days" would mean a pupil who sat four papers in one evening gets repeats
 * and a pupil who spread them over five weeks does not, for no reason a pupil
 * could understand.
 *
 * The fourth attempt failing loudly is deliberate and is discussed in
 * docs/lx5-attempt-engine.md. The alternative — quietly repeating questions —
 * is the failure the pupil notices and we do not.
 */
export const RECENT_ATTEMPT_WINDOW = 3

export const GENERATOR_VERSION = 'lx5.1'

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

/** One blueprint rule, flattened with the section it belongs to. */
export interface RuleSpec {
  ruleId: string
  sectionOrdinal: number
  sectionId: string
  ruleOrdinal: number
  topicCode: string | null
  difficulty: string | null
  format: string | null
  itemCount: number
  pointValuePerItem: number
}

export interface SelectionInput {
  blueprintCode: string
  rules: readonly RuleSpec[]
  /** Rule id -> the approved item ids it may draw on. */
  pools: ReadonlyMap<string, readonly string[]>
  /** Items this student has seen in the last RECENT_ATTEMPT_WINDOW attempts. */
  recentlySeen: ReadonlySet<string>
  rng: Rng
}

export interface SelectedItem {
  itemId: string
  ruleId: string
  sectionOrdinal: number
}

/**
 * Walk every rule and pick its items, or fail naming every rule that could not
 * be satisfied.
 *
 * Three properties matter and all three are load-bearing:
 *
 * **It is random, not the first N rows.** `sample` is a full Fisher-Yates over
 * the eligible pool. Generating twice from the same blueprint with different
 * seeds gives different papers, which is the difference between a bank of 240
 * items and a bank of 80.
 *
 * **It never returns a short paper.** Every rule is walked even after the first
 * failure, so the error names all of them at once — the same contract the
 * taxonomy importer keeps. A caller cannot accidentally use a partial result
 * because there is no partial result to use.
 *
 * **A rule never reuses an item an earlier rule took.** Two rules can overlap
 * (a strand rule and a leaf rule under it), and without this a pupil would see
 * the same question twice in one paper. `UNIQUE (attempt_id, item_id)` catches
 * it at the database too, but as a corruption check rather than as the plan.
 */
export function selectItems(input: SelectionInput): SelectedItem[] {
  const chosen: SelectedItem[] = []
  const taken = new Set<string>()
  const shortfalls: RuleShortfall[] = []

  for (const rule of input.rules) {
    const pool = input.pools.get(rule.ruleId) ?? []

    let excludedAsAlreadyChosen = 0
    let excludedAsRecent = 0
    const available: string[] = []

    for (const itemId of pool) {
      if (taken.has(itemId)) {
        excludedAsAlreadyChosen += 1
        continue
      }
      if (input.recentlySeen.has(itemId)) {
        excludedAsRecent += 1
        continue
      }
      available.push(itemId)
    }

    if (available.length < rule.itemCount) {
      shortfalls.push({
        ruleId: rule.ruleId,
        sectionOrdinal: rule.sectionOrdinal,
        ruleOrdinal: rule.ruleOrdinal,
        topicCode: rule.topicCode,
        difficulty: rule.difficulty,
        format: rule.format,
        required: rule.itemCount,
        approved: pool.length,
        excludedAsRecent,
        excludedAsAlreadyChosen,
        available: available.length,
      })
      continue
    }

    for (const itemId of sample(available, rule.itemCount, input.rng)) {
      taken.add(itemId)
      chosen.push({ itemId, ruleId: rule.ruleId, sectionOrdinal: rule.sectionOrdinal })
    }
  }

  if (shortfalls.length > 0) {
    throw new AttemptGenerationError(input.blueprintCode, shortfalls)
  }

  return chosen
}

/**
 * Paper order: sections in blueprint order, items shuffled within their section.
 *
 * Within-section shuffling matters because the rules are walked in order, so
 * without it every paper would run "all the easy tense questions, then all the
 * medium ones" — the rule structure would be legible from the question order,
 * and a pupil could infer a question's difficulty before reading it.
 */
export function orderPaper(chosen: readonly SelectedItem[], rng: Rng): SelectedItem[] {
  const bySection = new Map<number, SelectedItem[]>()
  for (const item of chosen) {
    const bucket = bySection.get(item.sectionOrdinal) ?? []
    bucket.push(item)
    bySection.set(item.sectionOrdinal, bucket)
  }

  return [...bySection.keys()]
    .sort((a, b) => a - b)
    .flatMap((ordinal) => shuffle(bySection.get(ordinal) ?? [], rng))
}

// ---------------------------------------------------------------------------
// Snapshotting
// ---------------------------------------------------------------------------

export interface SourceOption {
  label: string
  body: string
  isCorrect: boolean
}

export interface SourceAccepted {
  value: string
  matchMode: MatchMode
  numericTolerance: number | null
}

export interface SourcePart {
  partOrdinal: number
  format: PartFormat
  pointValue: number
  stem: string
  explanation: string | null
  topicId: string
  topicCode: string
  options: SourceOption[]
  acceptedAnswers: SourceAccepted[]
}

export interface SourceItem {
  id: string
  publicRef: string
  format: ItemFormat
  pointValue: number
  stem: string
  explanation: string | null
  topicId: string
  topicCode: string
  options: SourceOption[]
  acceptedAnswers: SourceAccepted[]
  parts: SourcePart[]
}

/**
 * The paper is snapshotted rather than referenced.
 *
 * An approved item is frozen but not immutable: LX-3 lets it be withdrawn to
 * `draft`, edited and re-approved. Scoring an attempt against the *current* item
 * would mark a pupil against a question they were never shown, and the review
 * screen would show them a question they did not answer. Both halves are copied
 * at generation time, so an attempt is self-contained and its review is exact
 * for as long as the row survives.
 */
export function buildPresented(item: SourceItem, rng: Rng): Presented {
  const presented: Presented = {
    itemRef: item.publicRef,
    format: item.format,
    stem: item.stem,
    pointValue: item.pointValue,
    topicCode: item.topicCode,
  }

  if (item.format === 'mcq') {
    presented.options = presentOptions(item.options, rng)
  }

  if (item.format === 'extended') {
    presented.parts = item.parts.map((part): PresentedPart => {
      const view: PresentedPart = {
        ordinal: part.partOrdinal,
        format: part.format,
        stem: part.stem,
        pointValue: part.pointValue,
        topicCode: part.topicCode,
      }
      if (part.format === 'mcq') view.options = presentOptions(part.options, rng)
      return view
    })
  }

  return presented
}

/**
 * Options in presented order, with `isCorrect` dropped on the way through.
 *
 * The shuffle is not cosmetic. Authors write the key in a habitual position —
 * LX-3's `key-balance` report exists because they do — and a pupil who notices
 * that Բ is the answer more often than chance has been handed marks. Shuffling
 * per attempt removes the pattern without anybody having to author against it.
 *
 * This is also why the key is stored as a *label* and never as an index: after
 * this shuffle, position means nothing.
 */
function presentOptions(options: readonly SourceOption[], rng: Rng): PresentedOption[] {
  return shuffle(options, rng).map((option): PresentedOption => ({ label: option.label, body: option.body }))
}

/** The half that never leaves the server before submission. */
export function buildAnswerKey(item: SourceItem): AnswerKey {
  const key: AnswerKey = {
    format: item.format,
    explanation: item.explanation,
  }

  if (item.format === 'mcq') {
    key.correctLabel = item.options.find((option) => option.isCorrect)?.label
  }

  if (item.format === 'short_answer') {
    key.acceptedAnswers = item.acceptedAnswers.map(toAcceptedKey)
  }

  if (item.format === 'extended') {
    key.parts = item.parts.map((part): PartKey => {
      const partKey: PartKey = {
        ordinal: part.partOrdinal,
        format: part.format,
        pointValue: part.pointValue,
        topicId: part.topicId,
        explanation: part.explanation,
      }
      if (part.format === 'mcq') {
        partKey.correctLabel = part.options.find((option) => option.isCorrect)?.label
      } else {
        partKey.acceptedAnswers = part.acceptedAnswers.map(toAcceptedKey)
      }
      return partKey
    })
  }

  return key
}

const toAcceptedKey = (accepted: SourceAccepted): AcceptedAnswerKey => ({
  value: accepted.value,
  matchMode: accepted.matchMode,
  numericTolerance: accepted.numericTolerance,
})
