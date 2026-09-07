/**
 * The cheap checks — the ones a script can make so a human does not have to.
 *
 * They exist to protect the reviewer's attention, which is the scarce resource
 * here. Nothing in this file is a judgement about whether an item is *good*;
 * that is what docs/review-checklist.md and a second person are for. These only
 * catch the mechanical tells, and each one names the checklist item it is
 * standing in for so a reviewer knows what has and has not been done for them.
 *
 * `error` blocks submission. `warning` is printed to the author at submit and
 * again to the reviewer at `review show` — it is a place to look, not a verdict.
 */

// Armenian letters only: the block also holds punctuation (՞ ՝ ՛) that must not
// end up inside a word when comparing the stem against the options.
const WORD = /[Ա-Ֆա-ևA-Za-z0-9]+/gu

export type Severity = 'error' | 'warning'

export interface Finding {
  readonly severity: Severity
  readonly code: string
  readonly message: string
  /** Which numbered check in docs/review-checklist.md this stands in for. */
  readonly check?: number
}

export interface PreflightOption {
  label: string
  body: string
  isCorrect: boolean
}

export interface PreflightItem {
  format: 'mcq' | 'short_answer' | 'extended'
  difficulty: 'easy' | 'medium' | 'hard'
  stem: string
  explanation?: string | null | undefined
  options?: PreflightOption[] | undefined
  parts?: PreflightItem[] | undefined
}

/** Phrasings whose meaning depends on the printed order of the options. */
const POSITIONAL = [
  /\ball of the above\b/i,
  /\bnone of the above\b/i,
  /\bboth [ab] and [ab]\b/i,
  /վերոնշյալ/i,
  /բոլոր[աը]?\s+պատասխան/i,
  /ոչ\s+մի\s+պատասխան/i,
]

/** Absolutes read as false to a test-wise pupil, so an absolute in the key is a tell. */
const ABSOLUTES = [/\balways\b/i, /\bnever\b/i, /\ball\b/i, /միշտ/i, /երբեք/i, /բոլոր/i]

const normalize = (s: string) => s.replace(/\s+/g, ' ').trim().toLocaleLowerCase()

const words = (s: string): string[] => (s.match(WORD) ?? []).map((w) => w.toLocaleLowerCase())

function checkText(where: string, value: string, findings: Finding[]): void {
  if (/^\s*<.*>\s*$/s.test(value)) {
    findings.push({
      severity: 'error',
      code: 'placeholder_text',
      message: `${where} is still a template placeholder`,
    })
  }
  if (value.includes('�')) {
    findings.push({
      severity: 'error',
      code: 'mangled_text',
      message: `${where} contains a replacement character (�) — the Armenian text did not survive wherever it was copied from`,
      check: 6,
    })
  }
  if (/\s{2,}/.test(value) || value !== value.trim()) {
    findings.push({
      severity: 'warning',
      code: 'loose_whitespace',
      message: `${where} has doubled or trailing whitespace`,
      check: 6,
    })
  }
}

function checkStem(where: string, item: PreflightItem, findings: Finding[]): void {
  checkText(`${where} stem`, item.stem, findings)

  const length = item.stem.trim().length
  if (length < 15) {
    findings.push({
      severity: 'warning',
      code: 'stem_very_short',
      message: `${where} stem is ${length} characters — check nothing was lost, and that the question is answerable without a diagram that is not here`,
      check: 6,
    })
  }
  if (length > 600) {
    findings.push({
      severity: 'warning',
      code: 'stem_very_long',
      message: `${where} stem is ${length} characters — check this is one question and not a pasted block`,
      check: 6,
    })
  }
  if (/^\s*\d+\s*[.)]/.test(item.stem)) {
    findings.push({
      severity: 'warning',
      code: 'stem_leading_number',
      message: `${where} stem begins with a question number — numbering belongs to the paper, not the item`,
      check: 6,
    })
  }
  if (item.difficulty === 'hard' && !item.explanation?.trim()) {
    findings.push({
      severity: 'warning',
      code: 'hard_without_explanation',
      message: `${where} is rated hard and has no explanation — this is the item a pupil most needs one for`,
      check: 6,
    })
  }
}

function checkOptions(where: string, item: PreflightItem, findings: Finding[]): void {
  const options = item.options ?? []
  if (options.length === 0) return

  for (const option of options) checkText(`${where} option ${option.label}`, option.body, findings)

  const bodies = new Map<string, string>()
  for (const option of options) {
    const key = normalize(option.body)
    const seen = bodies.get(key)
    if (seen) {
      findings.push({
        severity: 'error',
        code: 'duplicate_option',
        message: `${where} options ${seen} and ${option.label} say the same thing`,
        check: 2,
      })
    } else {
      bodies.set(key, option.label)
    }
  }

  for (const a of options) {
    for (const b of options) {
      if (a === b) continue
      const [x, y] = [normalize(a.body), normalize(b.body)]
      if (x.length > 2 && y.startsWith(x) && x !== y) {
        findings.push({
          severity: 'warning',
          code: 'option_is_prefix',
          message: `${where} option ${a.label} is the opening of option ${b.label} — a pupil reads that as a hint that one of the two is right`,
          check: 2,
        })
      }
    }
  }

  for (const option of options) {
    if (POSITIONAL.some((pattern) => pattern.test(option.body))) {
      findings.push({
        severity: 'warning',
        code: 'positional_option',
        message: `${where} option ${option.label} refers to the other options by position. Options are presented shuffled, so rewrite it to stand on its own`,
        check: 3,
      })
    }
  }

  const key = options.find((o) => o.isCorrect)
  if (!key) return

  const others = options.filter((o) => !o.isCorrect)
  const longestOther = Math.max(0, ...others.map((o) => o.body.trim().length))
  const keyLength = key.body.trim().length
  if (others.length > 0 && keyLength > longestOther * 1.25 && keyLength - longestOther > 8) {
    findings.push({
      severity: 'warning',
      code: 'key_is_longest',
      message: `${where} the correct option is ${keyLength} characters against ${longestOther} for the longest distractor — length is the oldest tell there is`,
      check: 3,
    })
  }

  if (ABSOLUTES.some((pattern) => pattern.test(key.body))) {
    findings.push({
      severity: 'warning',
      code: 'absolute_in_key',
      message: `${where} the correct option contains an absolute ("always", "never", «միշտ», «երբեք»). A test-wise pupil reads absolutes as wrong, so this one cuts the other way`,
      check: 3,
    })
  }

  const stemWords = new Set(words(item.stem).filter((w) => w.length >= 5))
  const keyWords = new Set(words(key.body))
  const distractorWords = new Set(others.flatMap((o) => words(o.body)))
  const echoed = [...stemWords].filter((w) => keyWords.has(w) && !distractorWords.has(w))
  if (echoed.length > 0) {
    findings.push({
      severity: 'warning',
      code: 'stem_word_echoed_in_key',
      message: `${where} "${echoed.join('", "')}" appears in the stem and in the correct option only — a pupil can match words instead of knowing the topic`,
      check: 3,
    })
  }
}

/** Runs every mechanical check. Order is stable so output can be diffed. */
export function preflight(item: PreflightItem, where = 'item'): Finding[] {
  const findings: Finding[] = []
  checkStem(where, item, findings)
  checkOptions(where, item, findings)
  for (const [index, part] of (item.parts ?? []).entries()) {
    const label = `${where} part ${index + 1}:`
    checkStem(label, part, findings)
    checkOptions(label, part, findings)
  }
  return findings
}

export const blocking = (findings: Finding[]): Finding[] =>
  findings.filter((f) => f.severity === 'error')

export function renderFindings(findings: Finding[]): string {
  if (findings.length === 0) return '  (no automated findings)'
  return findings
    .map((f) => `  [${f.severity}] ${f.code}${f.check ? ` (check ${f.check})` : ''}: ${f.message}`)
    .join('\n')
}
