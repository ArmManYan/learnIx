/**
 * The validation an author meets before the database does: the item document
 * schema and the mechanical checks. No database — these are the checks that have
 * to be instant, because they run every time somebody saves a file.
 */

import { describe, expect, it } from 'vitest'
import { AuthoringError, itemTemplate, parseItemInput, preflight } from '../../src/authoring/index.js'

const document = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  subject: 'MATH',
  topic: 'MATH_EQ_LIN',
  format: 'mcq',
  difficulty: 'medium',
  pointValue: 1,
  sourceSpec: 'ATC Mathematics guide 2026, §2.3',
  createdFrom: 'original',
  stem: 'Որքա՞ն է 3x + 6 = 0 հավասարման արմատը։',
  options: [
    { label: 'Ա', body: '-2', isCorrect: true },
    { label: 'Բ', body: '2' },
    { label: 'Գ', body: '-6' },
    { label: 'Դ', body: '6' },
  ],
  ...over,
})

describe('the item document', () => {
  it('accepts a complete item', () => {
    const item = parseItemInput(document())
    expect(item.sourceSpec).toBe('ATC Mathematics guide 2026, §2.3')
    expect(item.options?.filter((o) => o.isCorrect)).toHaveLength(1)
  })

  it('refuses the template unfilled, and says which field', () => {
    expect(() => parseItemInput(itemTemplate('MATH'))).toThrow(/sourceSpec.*placeholder/s)
  })

  it.each(['sourceSpec', 'topic', 'stem', 'difficulty'])('requires %s', (field) => {
    const { [field]: _removed, ...rest } = document()
    expect(() => parseItemInput(rest)).toThrow(AuthoringError)
  })

  it('refuses a source_spec that is only a placeholder, even a plausible one', () => {
    expect(() => parseItemInput(document({ sourceSpec: '<the guide>' }))).toThrow(/placeholder/)
  })

  it('refuses two correct options, and none', () => {
    expect(() =>
      parseItemInput(
        document({
          options: [
            { label: 'Ա', body: '-2', isCorrect: true },
            { label: 'Բ', body: '2', isCorrect: true },
          ],
        }),
      ),
    ).toThrow(/exactly one option/)

    expect(() =>
      parseItemInput(
        document({
          options: [
            { label: 'Ա', body: '-2' },
            { label: 'Բ', body: '2' },
          ],
        }),
      ),
    ).toThrow(/exactly one option/)
  })

  it('refuses two options that say the same thing', () => {
    expect(() =>
      parseItemInput(
        document({
          options: [
            { label: 'Ա', body: '-2', isCorrect: true },
            { label: 'Բ', body: '  -2 ' },
            { label: 'Գ', body: '6' },
          ],
        }),
      ),
    ).toThrow(/say the same thing/)
  })

  it('refuses an mcq carrying accepted answers, and a short_answer carrying options', () => {
    expect(() => parseItemInput(document({ acceptedAnswers: [{ value: '-2', isPrimary: true }] }))).toThrow(
      /not accepted answers/,
    )
    expect(() =>
      parseItemInput(document({ format: 'short_answer', acceptedAnswers: [{ value: '-2', isPrimary: true }] })),
    ).toThrow(/not options/)
  })

  it('refuses a numeric accepted answer with no tolerance', () => {
    expect(() =>
      parseItemInput(
        document({
          format: 'short_answer',
          options: undefined,
          acceptedAnswers: [{ value: '3.14', matchMode: 'numeric', isPrimary: true }],
        }),
      ),
    ).toThrow(/numericTolerance is required/)
  })

  it('reports every problem at once rather than the first', () => {
    try {
      parseItemInput(document({ sourceSpec: '', topic: 'lower case', pointValue: -1 }))
      expect.unreachable('should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(AuthoringError)
      expect((error as AuthoringError).problems.length).toBeGreaterThan(2)
    }
  })
})

describe('the mechanical checks', () => {
  const item = (over: Partial<Parameters<typeof preflight>[0]> = {}) =>
    preflight({
      format: 'mcq',
      difficulty: 'medium',
      stem: 'Ո՞րն է ֆոտոսինթեզի հիմնական արգասիքը։',
      options: [
        { label: 'Ա', body: 'ածխաթթու գազ', isCorrect: false },
        { label: 'Բ', body: 'թթվածին', isCorrect: true },
        { label: 'Գ', body: 'ազոտ', isCorrect: false },
      ],
      ...over,
    })

  const codes = (findings: ReturnType<typeof preflight>) => findings.map((f) => f.code)

  it('passes an item with nothing mechanically wrong', () => {
    expect(item()).toEqual([])
  })

  it('flags the correct option being conspicuously the longest', () => {
    const findings = item({
      options: [
        { label: 'Ա', body: 'ազոտ', isCorrect: false },
        { label: 'Բ', body: 'գազ', isCorrect: false },
        {
          label: 'Գ',
          body: 'թթվածին, որը արտազատվում է ջրի քայքայման արդյունքում',
          isCorrect: true,
        },
      ],
    })
    expect(codes(findings)).toContain('key_is_longest')
  })

  it('flags an option that only means anything in printed order', () => {
    const findings = item({
      options: [
        { label: 'Ա', body: 'թթվածին', isCorrect: true },
        { label: 'Բ', body: 'ազոտ', isCorrect: false },
        { label: 'Գ', body: 'բոլոր պատասխանները ճիշտ են', isCorrect: false },
      ],
    })
    expect(codes(findings)).toContain('positional_option')
  })

  it('flags a word carried from the stem into the correct option only', () => {
    const findings = item({
      stem: 'Ո՞րն է ֆոտոսինթեզի արգասիքը։',
      options: [
        { label: 'Ա', body: 'ֆոտոսինթեզի թթվածինը', isCorrect: true },
        { label: 'Բ', body: 'ազոտ', isCorrect: false },
        { label: 'Գ', body: 'ջուր', isCorrect: false },
      ],
    })
    expect(codes(findings)).toContain('stem_word_echoed_in_key')
  })

  it('treats mangled text as blocking and loose whitespace as not', () => {
    const mangled = item({ stem: 'Ո՞րն է ֆոտոսինթեզի հիմն�կան արգասիքը։' })
    expect(mangled.find((f) => f.code === 'mangled_text')?.severity).toBe('error')

    const loose = item({ stem: 'Ո՞րն է  ֆոտոսինթեզի հիմնական արգասիքը։' })
    expect(loose.find((f) => f.code === 'loose_whitespace')?.severity).toBe('warning')
  })

  it('notices a hard item with nothing to teach the pupil who got it wrong', () => {
    expect(codes(item({ difficulty: 'hard' }))).toContain('hard_without_explanation')
    expect(codes(item({ difficulty: 'hard', explanation: 'Ջրի քայքայումից։' }))).not.toContain(
      'hard_without_explanation',
    )
  })
})
