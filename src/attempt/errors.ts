/**
 * What the attempt engine refuses, and why the generation failure is its own
 * type.
 *
 * `AttemptError` mirrors `AuthoringError`: a list of problems rather than the
 * first one, because the caller fixing them wants one pass and not a
 * conversation.
 *
 * `AttemptGenerationError` carries structure as well as prose. A shortfall has
 * to be *debuggable* — the ticket's word — and "not enough items" is not
 * debuggable. Which rule, which node, how many were needed, how many exist
 * approved, and how many were removed as recently seen are four different
 * numbers that point at three different fixes: write more items, widen the
 * recency window, or accept that this pupil has exhausted the bank.
 */

export class AttemptError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.length === 1 ? problems[0]! : `\n  - ${problems.join('\n  - ')}`)
    this.name = 'AttemptError'
  }

  static of(problem: string): AttemptError {
    return new AttemptError([problem])
  }
}

/** One rule that could not be satisfied, with the arithmetic that failed. */
export interface RuleShortfall {
  readonly ruleId: string
  readonly sectionOrdinal: number
  readonly ruleOrdinal: number
  /** The taxonomy code the rule names, or null for "any topic". */
  readonly topicCode: string | null
  readonly difficulty: string | null
  readonly format: string | null
  /** What the rule asks for. */
  readonly required: number
  /** Approved, source_spec-bearing, top-level items matching the rule. */
  readonly approved: number
  /** Of those, how many were removed because this student has seen them. */
  readonly excludedAsRecent: number
  /** Of those, how many were removed because an earlier rule already took them. */
  readonly excludedAsAlreadyChosen: number
  /** What was left to choose from. */
  readonly available: number
}

/**
 * Generation failed. Never partially: a short paper is not a paper, and the one
 * thing worse than refusing to generate is handing a pupil a test that quietly
 * under-samples the topic they are weakest at.
 *
 * Every failed rule is reported, not just the first — the same "report every
 * problem in one pass" contract the taxonomy importer and `AuthoringError`
 * already keep.
 */
export class AttemptGenerationError extends AttemptError {
  constructor(
    readonly blueprintCode: string,
    readonly shortfalls: RuleShortfall[],
  ) {
    super([
      `blueprint ${blueprintCode} cannot be satisfied`,
      ...shortfalls.map(describeShortfall),
    ])
    this.name = 'AttemptGenerationError'
  }
}

export function describeShortfall(s: RuleShortfall): string {
  const target = [s.topicCode ?? 'any topic', s.format ?? 'any format', s.difficulty ?? 'any difficulty'].join(', ')
  const parts = [
    `needs ${s.required}`,
    `${s.approved} approved`,
    `${s.excludedAsRecent} excluded as recently seen`,
    `${s.excludedAsAlreadyChosen} already used by an earlier rule`,
    `${s.available} available`,
  ]
  return `section ${s.sectionOrdinal} rule ${s.ruleOrdinal} (${target}): ${parts.join(', ')}`
}
